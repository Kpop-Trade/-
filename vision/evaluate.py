"""検索精度の評価
python3 vision/evaluate.py --selftest 100   # 索引内の画像を加工して擬似テスト(すぐ試せる)
python3 vision/evaluate.py --init           # vision/eval/ の写真から labels.csv のひな形を作る
python3 vision/evaluate.py                  # labels.csv を使って本番の評価
"""
import argparse
import csv
import os
import sys
import numpy as np
from PIL import Image, ImageEnhance, ImageFilter
sys.path.insert(0, os.path.dirname(os.path.abspath(file)))
from common import (HERE, embed, load_bgr, load_cards, load_index, local_image,
prepare)
EVAL_DIR = os.path.join(HERE, "eval")
LABELS = os.path.join(EVAL_DIR, "labels.csv")
IMG_EXT = (".jpg", ".jpeg", ".png", ".webp")
def perturb(img, rng):
"""メルカリ風に: 背景に置く・回転・明るさ・ぼかし"""
w, h = img.size
bg = tuple(int(x) for x in rng.integers(30, 230, 3))
canvas = Image.new("RGB", (int(w * 1.5), int(h * 1.5)), bg)
card = img.rotate(float(rng.uniform(-10, 10)), expand=True, fillcolor=bg, resample=Image.BICUBIC)
ox = (canvas.width - card.width) // 2 + int(rng.integers(-15, 15))
oy = (canvas.height - card.height) // 2 + int(rng.integers(-15, 15))
canvas.paste(card, (ox, oy))
canvas = ImageEnhance.Brightness(canvas).enhance(float(rng.uniform(0.7, 1.3)))
return canvas.filter(ImageFilter.GaussianBlur(float(rng.uniform(0, 1.2))))
def run(items, ids, vecs, use_crop):
pos = {cid: i for i, cid in enumerate(ids)}
ranks, fails = [], []
for k in range(0, len(items), 16):
chunk = items[k : k + 16]
qs = embed([prepare(it["img"], use_crop)[0] for it in chunk])
for it, q in zip(chunk, qs):
if it["card_id"] not in pos:
continue
sims = vecs @ q
rank = int((sims > sims[pos[it["card_id"]]]).sum()) + 1
ranks.append(rank)
if rank > 1:
fails.append((it["name"], it["card_id"], ids[int(np.argmax(sims))], rank))
return ranks, fails
def report(title, ranks, fails):
n = len(ranks)
if not n:
print(f"{title}: 評価できる画像がありません")
return
t = lambda k: sum(r <= k for r in ranks) / n * 100
print(f"{title}: {n}枚  1位一致 {t(1):.0f}% / 上位5位 {t(5):.0f}% / 上位10位 {t(10):.0f}%")
for name, true_id, pred, rank in fails[:5]:
print(f"    × {name}: 正解 {true_id} は{rank}位(1位は {pred})")
def main():
ap = argparse.ArgumentParser()
ap.add_argument("--selftest", type=int, default=0)
ap.add_argument("--init", action="store_true")
args = ap.parse_args()
if args.init:
os.makedirs(EVAL_DIR, exist_ok=True)
rows = []
if os.path.exists(LABELS):
with open(LABELS, encoding="utf-8") as f:
rows = list(csv.reader(f))[1:]
have = {r[0] for r in rows if r}
for fn in sorted(os.listdir(EVAL_DIR)):
if fn.lower().endswith(IMG_EXT) and fn not in have:
rows.append([fn, ""])
with open(LABELS, "w", newline="", encoding="utf-8") as f:
w = csv.writer(f)
w.writerow(["file", "card_id"])
w.writerows(rows)
print(f"{LABELS} を作りました。card_id 列に正解のカードIDを入れてください(写真は {EVAL_DIR}/ に置く)")
return
ids, vecs, meta = load_index()
if not ids:
sys.exit("索引がありません。先に python3 vision/build_index.py を実行してください")
items = []
if args.selftest:
rng = np.random.default_rng(42)
cards = {c.get("id"): c for c in load_cards()}
pool = [cid for cid in ids if cid in cards and local_image(cards[cid])]
pick = rng.choice(len(pool), size=min(args.selftest, len(pool)), replace=False)
for i in pick:
cid = pool[int(i)]
img = Image.open(local_image(cards[cid])).convert("RGB")
items.append({"name": cid, "card_id": cid, "img": load_bgr(perturb(img, rng))})
print("※擬似テストです。反射や手の写り込みがない分、実際の写真より甘い結果になります")
else:
if not os.path.exists(LABELS):
sys.exit("labels.csv がありません。--init で作るか、--selftest を使ってください")
with open(LABELS, encoding="utf-8") as f:
for r in list(csv.reader(f))[1:]:
if len(r) >= 2 and r[1].strip():
p = os.path.join(EVAL_DIR, r[0])
if os.path.exists(p):
items.append({"name": r[0], "card_id": r[1].strip(), "img": load_bgr(p)})
if not items:
sys.exit("正解ラベル付きの写真がありません(labels.csv の card_id を埋めてください)")
r1, f1 = run(items, ids, vecs, use_crop=True)
r0, f0 = run(items, ids, vecs, use_crop=False)
report("切り出しあり", r1, f1)
report("切り出しなし", r0, f0)
if name == "main":
main()
