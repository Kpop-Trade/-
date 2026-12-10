"""共通処理: カード切り出し(輪郭検出+台形補正)とDINOv2特徴量"""
import json
import os
import cv2
import numpy as np
from PIL import Image
MODEL_NAME = os.environ.get("DINO_MODEL", "facebook/dinov2-small")
OUT_W, OUT_H = 196, 308
WARP_W, WARP_H = 392, 616
HERE = os.path.dirname(os.path.abspath(file))
INDEX_DIR = os.path.join(HERE, "index")
CATALOG_PATH = "catalog.json"
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)
_model = None
def load_model():
global _model
if _model is None:
import torch
from transformers import AutoModel
torch.set_num_threads(max(1, os.cpu_count() or 2))
_model = AutoModel.from_pretrained(MODEL_NAME).eval()
return _model
def load_bgr(src):
img = src.convert("RGB") if isinstance(src, Image.Image) else Image.open(src).convert("RGB")
return cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)
def order_points(pts):
pts = np.asarray(pts, dtype=np.float32).reshape(4, 2)
s = pts.sum(axis=1)
d = np.diff(pts, axis=1).ravel()
return np.array(
[pts[np.argmin(s)], pts[np.argmin(d)], pts[np.argmax(s)], pts[np.argmax(d)]],
dtype=np.float32,
)
def quad_size(q):
w = (np.linalg.norm(q[1] - q[0]) + np.linalg.norm(q[2] - q[3])) / 2
h = (np.linalg.norm(q[3] - q[0]) + np.linalg.norm(q[2] - q[1])) / 2
return float(w), float(h)
def find_card_quad(bgr):
"""写真の中でいちばん大きい「カードらしい四角形」を探す。見つからなければ None"""
h, w = bgr.shape[:2]
scale = 640.0 / max(h, w)
small = cv2.resize(bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else bgr
sh, sw = small.shape[:2]
gray = cv2.GaussianBlur(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), (5, 5), 0)
edges = cv2.Canny(gray, 40, 120)
edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=2)
cnts, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
for c in sorted(cnts, key=cv2.contourArea, reverse=True)[:10]:
if cv2.contourArea(c) < 0.15 * sw * sh:
break
approx = cv2.approxPolyDP(c, 0.02 * cv2.arcLength(c, True), True)
if len(approx) != 4 or not cv2.isContourConvex(approx):
continue
quad = order_points(approx)
qw, qh = quad_size(quad)
if max(qw, qh) == 0:
continue
if 0.5 <= min(qw, qh) / max(qw, qh) <= 0.85:
return quad / scale if scale < 1 else quad
return None
def warp_card(bgr, quad):
qw, qh = quad_size(quad)
landscape = qw > qh
W, H = (WARP_H, WARP_W) if landscape else (WARP_W, WARP_H)
dst = np.array([[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]], dtype=np.float32)
out = cv2.warpPerspective(bgr, cv2.getPerspectiveTransform(quad, dst), (W, H))
if landscape:
out = cv2.rotate(out, cv2.ROTATE_90_CLOCKWISE)
my, mx = int(out.shape[0] * 0.02), int(out.shape[1] * 0.02)
return out[my : out.shape[0] - my, mx : out.shape[1] - mx]
def crop_card(bgr):
quad = find_card_quad(bgr)
if quad is None:
return bgr, False
return warp_card(bgr, quad), True
def to_tensor(bgr):
rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
rgb = cv2.resize(rgb, (OUT_W, OUT_H), interpolation=cv2.INTER_AREA)
x = (rgb.astype(np.float32) / 255.0 - MEAN) / STD
return x.transpose(2, 0, 1)
def prepare(bgr, use_crop=True):
img, cropped = crop_card(bgr) if use_crop else (bgr, False)
return to_tensor(img), cropped
def embed(xs):
"""xs: to_tensor() の配列のリスト → L2正規化済みベクトル (N, 768)"""
import torch
import torch.nn.functional as F
model = load_model()
with torch.no_grad():
h = model(pixel_values=torch.from_numpy(np.stack(xs))).last_hidden_state
cls = F.normalize(h[:, 0], dim=-1)
patch = F.normalize(h[:, 1:].mean(dim=1), dim=-1)
v = F.normalize(torch.cat([cls, patch], dim=-1), dim=-1)
return v.numpy().astype(np.float32)
def load_cards():
with open(CATALOG_PATH, encoding="utf-8") as f:
j = json.load(f)
return j if isinstance(j, list) else j.get("cards", [])
def local_image(card):
for k in ("image", "cleanPhoto", "photo"):
v = card.get(k)
if v and not str(v).startswith("http") and os.path.exists(v):
return v
return None
def load_index():
ids_p = os.path.join(INDEX_DIR, "ids.json")
vec_p = os.path.join(INDEX_DIR, "embeddings.npy")
meta_p = os.path.join(INDEX_DIR, "meta.json")
if not (os.path.exists(ids_p) and os.path.exists(vec_p)):
return [], np.zeros((0, 0), np.float32), {}
with open(ids_p, encoding="utf-8") as f:
ids = json.load(f)
vecs = np.load(vec_p)
meta = {}
if os.path.exists(meta_p):
with open(meta_p, encoding="utf-8") as f:
meta = json.load(f)
return ids, vecs, meta
def save_index(ids, vecs, meta):
os.makedirs(INDEX_DIR, exist_ok=True)
def atomic(name, writer, mode):
path = os.path.join(INDEX_DIR, name)
tmp = path + ".tmp"
with open(tmp, mode) as f:
writer(f)
os.replace(tmp, path)
atomic("embeddings.npy", lambda f: np.save(f, vecs), "wb")
atomic("ids.json", lambda f: f.write(json.dumps(ids, ensure_ascii=False)), "w")
atomic("meta.json", lambda f: f.write(json.dumps(meta, ensure_ascii=False, indent=2)), "w")
