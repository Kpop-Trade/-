# ガイド枠 自動切り抜き: 引き継ぎ

## 目的
ガイド枠付き自動切り抜きの精度・安定性を大幅に上げる。後段(DINOv2検索)の一貫性に直結する。

## Step 0 現状(調査済み)
- 技術: ブラウザの素のJS。OpenCV等は未使用。Canvas 2D+自前の色差・Sobel・RANSAC。
- 担当: index.html の #single-guide-frame(幅54%, aspect-ratio 1/1.55)、js/single-guide-cam.js の snapSingleGuideCam → createCapturedPhoto、card-frame-detector.js の detectCardQuad / warpCardFromVideo、ライブ枠色は drawOverlay / updateFrameFeedback。guide-cam-bulk.js は固定グリッドで四隅検出は未使用。
- 入出力: detectCardQuad(video, guideNorm{x,y,w,h 0〜1}) → null または {box, corners[TL,TR,BR,BL], focus, edgeScore, confidence, aspect,...}。warpCardFromVideo(video, corners, brightness) → canvas。失敗時はガイド枠の軸平行クロップに落ちる。
- 後段の規格: 縦向き 660×1020(比1.545)、双線形sRGB、内側0.8%(WARP_INSET)、JPEG品質0.9。DINOv2は Xenova/dinov2-base。
- 現アルゴリズムの弱点: 縦横の投影でAABBを取る(軸平行)ため回転・台形に弱い。候補は1本のみ。輝度245超を背景から捨てるので白飛びで即null。メインスレッド処理。

## Step 1 ベースライン(合成74枚, IoU≥0.95を成功)
- 全体 5.4%(4/74)、IoU≥0.90 18.9%、未検出31、ずれ39、隅誤差中央値27.7px(長辺の2.0%)
- 回転±30°・透視・枠外・白飛びは四隅が返らない。正面は IoU 0.93 付近で0.95に届かない(隅が1〜2%ずれる)
- 処理時間 Node上で中央値201ms(15fpsの66msに未達)。実写真は未用意(置き場: eval/guide-crop/real/)
- 計測スクリプト: eval/guide-crop/run-baseline.mjs

## 方針(確定)
1. 回転±30°・透視・枠ずれ/はみ出しはメインの改修対象。白飛びだけ別トラック。
2. 評価指標に「切り抜きのDINOv2埋め込みの、正解との類似度」を追加。IoU閾値はその相関を見てから見直す。
3. 評価データ拡充: 二重縁(トップローダー風)の合成、4隅タップのラベル付けページ eval/guide-crop/label.html。

## Step 2 実装順(1つ終えるごとに同じ評価セットで再計測し、採否を表で報告)
A. 傾きに対応した候補生成(輝度勾配エッジ→線分/RANSACで4辺→交点)、複数候補をスコアリング、探索範囲を拡大
B. 隅の精密化(辺の近傍で勾配最大点にスナップして再フィット、二重縁は内側優先)
C. 白飛び対策(局所コントラスト補正+勾配ベース、検出不能でもnullでなくconfidenceを下げて返す)
D. 二段構え(ライブ: 長辺200〜256px・間引き・Worker・EMA平滑化 / 撮影後: 精度優先で500ms以内)。実機で時間計測
E. 戻り値に lowConfidence と reasons[] を追加。失敗時は従来の軸平行クロップにフォールバック

## 守ること
- 既存の公開API・関数名・呼び出し元は変えない(戻り値は拡張のみ)
- 後段の出力規格は変えない(縦向き660×1020, WARP_INSET 0.8%)
- 画像は外部送信しない。新しい通信や依存ライブラリは承認を得てから
- パラメータは設定オブジェクトにまとめる。小さなコミットごとに評価結果を残す
- 検出器の回帰テストを追加し、成功率が下がったら落ちるようにする

## ここまでの進捗(自動出力)

### 直近のコミット
90e24694 WIP: guide crop (handoff)
16bebdb9 Revert video element replacement to restore guide camera launch
4b4b8391 Fix LINE OAuth iOS storage fallback, X login home routing, and camera video reuse
c9bafc81 Fix iOS video reuse shrink on camera reopen and route X login to Home
a1786973 Recreate fresh video element on every camera open to bypass iOS WebKit reuse bug
51eedd89 Enforce fullscreen camera layout via MutationObserver across all scan flows
35ca1020 Lock fullscreen camera layout on retake and clean up guide UI
df139b2f Merge pull request #93 from Kpop-Trade/cursor/fix-guide-cam-retake-fullscreen-f6de

### ガイド枠関連の変更ファイル
 .firebase/hosting..cache |  43 +++++-----
 firebase-messaging-sw.js |   2 +
 functions-line/index.js  |  15 +++-
 index.html               | 206 ++++++++++++++++++++++++++++++-----------------
 js/single-guide-cam.js   |   4 +-
 5 files changed, 170 insertions(+), 100 deletions(-)

### eval/guide-crop の中身

---
## 【更新 12/13】main の変化と、作業の再スタート条件
- main は、このHANDOFFを書いた時点より先に進んでいる。スキャナー関連(js/smart-card-scanner.js 約1,400行・css/smart-card-scanner.css の新規追加)、card-frame-detector.js(約50行の変更)、js/single-guide-cam.js の変更が入った。
  → 上の「Step 0 現状」と「Step 1 ベースライン」は古い可能性がある。**必ず現在のコードで読み直し、ベースラインを測り直すこと。**
- eval/guide-crop(評価環境)は、どのブランチにも入っていない。前の作業AIの一時環境(/tmp)にだけあった。pushされていないので、**無いものとして作り直す**(合成データ生成+run-baseline)。
- CIは修復済み。**main へのpushは自動で本番にデプロイされる(--force付き)。** そのため、この作業は feat/guide-crop-v2 ブランチだけで行い、評価で改善を確認して私が承認するまで main にマージしない。
- 作業はこまめにコミットして、都度 origin に push する(環境が消えても失われないようにする)。

## 進捗（2026-12-13）
- `feat/guide-crop-v2` で `eval/guide-crop/scenes.js` と `run-baseline.mjs` を作成。木目・明るい机・スリーブ・回転±30°・透視・白飛び・枠ずれ・反射・指・ぼかし・暗所・二重縁を含む合成データ30枚で、IoUと隅誤差を測定する。
- 検出器本体は変更しない。標準実行はモデル取得をせず、DINOv2は `--with-dino` 指定時だけ実行する。
- 現行検出器の合成ベースライン: IoU 0.95以上は4/30枚(13.3%)。検出成功10枚に限った、1枚あたり4隅の平均誤差の中央値は8.99px(カード長辺比2.08%)。未検出20枚は隅誤差の中央値に含めない。詳細は `eval/guide-crop/baseline.json`。

## 進捗（2026-12-13、Step 2-A）
- ガイド枠を拡張したROIで輝度/彩度勾配のHough候補を作り、RANSAC直線を複数組み合わせて四辺候補を採点。従来検出は残し、信頼度の高い候補を返す。公開API/戻り値形式とワープ処理は変更していない。
- 同一合成30枚: IoU≥0.95 は4/30(13.3%)→30/30(100%)、検出数10→30、検出成功画像の隅誤差中央値8.99px→2.92px。
- 以前の未検出20枚: 通常3/3、木目1/1、明るい机2/2、回転6/6、透視3/3、白飛び2/2、枠ずれ2/2、反射1/1、暗所1/1を新たに検出。残り0枚。詳細は `eval/guide-crop/step-2a.json`。
- 制約/注意: 実写では未検証。既存の低テクスチャ裏面テストは旧版・更新版とも未検出。コード上の `WARP_INSET` は既存値0.025(2.5%)のまま(このHANDOFFに記載された0.8%とは不一致);変更していない。DINOv2は未計測。

### 現在の main の状態(自動出力)
```
  2867 card-frame-detector.js
   731 js/single-guide-cam.js
  1446 js/smart-card-scanner.js
     1 js/guide-cam-bulk.js
  5045 total

0f642250 Crop the card immediately and ignore oversized frames
ec839187 Shoot above 90 percent and let the card frame catch up
5f098280 Hold the shutter until the card stays recognized
ca094f00 Stabilize the smart card frame on the real card edges
bba3dcbb Tighten the separate smart card scanner crop and handoff
9626b6f3 Add a separate fullscreen smart card scanner

eval/ なし
```
