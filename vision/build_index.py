"""カタログの画像から特徴量の索引を作る(途中から再開可能)
使い方: python3 vision/build_index.py [--limit 200] [--group IVE] [--rebuild]
"""
import argparse
import os
import sys
import time
from datetime import datetime, timezone
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(file)))
from common import (MODEL_NAME, OUT_H, OUT_W, embed, load_bgr, load_cards,
load_index, local_image, prepare, save_index)
def main():
ap = argparse.ArgumentParser()
ap.add_argument("--limit", type=int, default=0, help="今回処理する最大枚数(お試し用)")
ap.add_argument("--group", default="", help="このグループだけ処理(kpopGroupと完全一致)")
ap.add_argument("--batch", type=int, default=16)
ap.add_argument("--save-every", type=int, default=200)
ap.add_argument("--rebuild", action="store_true", help="索引を作り直す")
args = ap.parse_args()
cards = load_cards()
ids, vecs, meta = load_index()
if args.rebuild:
ids, vecs, meta = [], np.zeros((0, 0), np.float32), {}
if ids and meta.get("model") not in (None, MODEL_NAME):
sys.exit(f"既存の索引はモデル {meta.get('model')} で作られています。--rebuild で作り直してください")
done = set(ids)
todo = []
for c in cards:
cid = c.get("id")
if not cid or cid in done:
continue
if args.group and c.get("kpopGroup") != args.group:
continue
p = local_image(c)
if p:
todo.append((cid, p))
if args.limit:
todo = todo[: args.limit]
print(f"対象 {len(todo)}枚 / 索引済み {len(ids)}枚 / モデル {MODEL_NAME}")
if not todo:
return
state = {"ids": ids, "vecs": vecs}
new_ids, new_vecs = [], []
def flush():
if not new_ids:
return
add = np.concatenate(new_vecs, axis=0)
v = state["vecs"]
state["vecs"] = add if v.size == 0 else np.concatenate([v, add], axis=0)
state["ids"] = state["ids"] + new_ids
save_index(state["ids"], state["vecs"], {
"model": MODEL_NAME, "dim": int(state["vecs"].shape[1]),
"input_size": [OUT_W, OUT_H], "count": len(state["ids"]),
"updated": datetime.now(timezone.utc).isoformat(),
})
new_ids.clear()
new_vecs.clear()
t0 = time.time()
cropped_n = failed = 0
for i in range(0, len(todo), args.batch):
xs, ok = [], []
for cid, p in todo[i : i + args.batch]:
try:
x, cropped = prepare(load_bgr(p))
xs.append(x)
ok.append(cid)
cropped_n += int(cropped)
except Exception as e:
failed += 1
print(f"  ⚠ {cid}: {str(e)[:100]}")
if xs:
new_vecs.append(embed(xs))
new_ids.extend(ok)
n = min(i + args.batch, len(todo))
if (i // args.batch) % 5 == 0 or n == len(todo):
sec = time.time() - t0
eta = sec / n * (len(todo) - n)
print(f"  {n}/{len(todo)} 切り出し成功 {cropped_n} / 失敗 {failed} / 残り約{eta/60:.0f}分", flush=True)
if len(new_ids) >= args.save_every:
flush()
flush()
print(f"✅ 完了: 索引 {len(state['ids'])}枚(切り出しできた割合 {cropped_n}/{len(todo)-failed})")
if name == "main":
main()
