"""写真から似ているカードを探す
使い方: python3 vision/search.py 写真.jpg [--top 5] [--no-crop] [--save-crop crop.jpg]
"""
import argparse
import os
import sys
import cv2
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(file)))
from common import crop_card, embed, load_bgr, load_cards, load_index, to_tensor
def main():
ap = argparse.ArgumentParser()
ap.add_argument("image")
ap.add_argument("--top", type=int, default=5)
ap.add_argument("--no-crop", action="store_true", help="切り出しをしない(比較用)")
ap.add_argument("--save-crop", default="", help="切り出し結果をこのパスに保存して確認できる")
args = ap.parse_args()
ids, vecs, meta = load_index()
if not ids:
sys.exit("索引がありません。先に python3 vision/build_index.py を実行してください")
bgr = load_bgr(args.image)
img, cropped = (bgr, False) if args.no_crop else crop_card(bgr)
if args.save_crop:
cv2.imwrite(args.save_crop, img)
print(f"切り出し: {'成功' if cropped else '失敗(元画像をそのまま使用)' if not args.no_crop else '未使用'}")
q = embed([to_tensor(img)])[0]
sims = vecs @ q
order = np.argsort(-sims)[: args.top]
cards = {c.get("id"): c for c in load_cards()}
for r, i in enumerate(order, 1):
c = cards.get(ids[i], {})
print(f"{r}. {sims[i]:.3f}  {ids[i]}  {c.get('kpopGroup','')} {c.get('member','')} / {c.get('albumName') or 'アルバム不明'} / 参考 {c.get('referencePrice')}")
if len(order) > 1 and sims[order[0]] - sims[order[1]] < 0.02:
print("⚠ 1位と2位の差が小さいです。似たカードが近いので、目視確認をおすすめします")
if name == "main":
main()
