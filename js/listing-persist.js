/**
 * 出品の永続化ヘルパー（blob: 排除・undefined 除去・Storage URL 判定）。
 * モジュール二重読み込みでも window.ListingPersist を共有する。
 */
(function () {
  "use strict";

  const HTTPS_IMAGE_RE = /^https:\/\/[^\s]+$/i;
  const DATA_IMAGE_RE = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/i;

  function isHttpsImageUrl(value) {
    return typeof value === "string" && value.length < 4096 && HTTPS_IMAGE_RE.test(value);
  }

  function isDataImageUrl(value) {
    return typeof value === "string" && value.length > 32 && value.length < 1000000 && DATA_IMAGE_RE.test(value);
  }

  function isPersistableImageSrc(value) {
    return isHttpsImageUrl(value) || isDataImageUrl(value);
  }

  function dataUrlToBlob(dataUrl) {
    try {
      const raw = String(dataUrl || "");
      const parts = raw.split(",");
      if (parts.length < 2) return null;
      const mime = (parts[0].match(/:(.*?);/) || [])[1] || "image/jpeg";
      const bin = atob(parts[1].replace(/\s/g, ""));
      const len = bin.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i += 1) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    } catch (_) {
      return null;
    }
  }

  function extensionForMime(mime) {
    const value = String(mime || "").toLowerCase();
    if (value.includes("webp")) return "webp";
    if (value.includes("png")) return "png";
    return "jpg";
  }

  /** Firestore が拒否する undefined を再帰的に除去し、配列の穴も埋める */
  function sanitizeFirestoreData(input) {
    if (input === undefined) return undefined;
    if (input === null) return null;
    if (typeof input === "function") return undefined;
    if (typeof input !== "object") return input;
    // Firestore FieldValue / Timestamp などはそのまま通す
    if (typeof input.toMillis === "function" || typeof input.isEqual === "function") return input;
    if (typeof input._methodName === "string") return input;
    if (Array.isArray(input)) {
      const out = [];
      for (let i = 0; i < input.length; i += 1) {
        const next = sanitizeFirestoreData(input[i]);
        out.push(next === undefined ? null : next);
      }
      return out;
    }
    const out = {};
    Object.keys(input).forEach((key) => {
      const next = sanitizeFirestoreData(input[key]);
      if (next !== undefined) out[key] = next;
    });
    return out;
  }

  function listingPhotoPayload(photo) {
    if (!photo) return { full: "", thumb: "" };
    if (typeof photo === "string") {
      const src = isPersistableImageSrc(photo) ? photo : "";
      return { full: src, thumb: src };
    }
    const fullCandidates = [photo.full, photo.thumbData, photo.thumb, photo.previewUrl, photo.url];
    const thumbCandidates = [photo.thumbData, photo.thumb, photo.full, photo.previewUrl, photo.url];
    let full = "";
    let thumb = "";
    for (let i = 0; i < fullCandidates.length; i += 1) {
      const value = String(fullCandidates[i] || "");
      if (value.startsWith("blob:")) continue;
      if (isPersistableImageSrc(value)) {
        full = value;
        break;
      }
    }
    for (let i = 0; i < thumbCandidates.length; i += 1) {
      const value = String(thumbCandidates[i] || "");
      if (value.startsWith("blob:")) continue;
      if (isPersistableImageSrc(value)) {
        thumb = value;
        break;
      }
    }
    let back = "";
    if (photo && typeof photo === "object") {
      const backCandidates = [photo.back, photo.backImage, photo.backImageUrl, photo.backPhoto];
      for (let i = 0; i < backCandidates.length; i += 1) {
        const value = String(backCandidates[i] || "");
        if (value.startsWith("blob:")) continue;
        if (isPersistableImageSrc(value)) {
          back = value;
          break;
        }
      }
    }
    return { full: full || thumb, thumb: thumb || full, back };
  }

  function listingBackDocs(photos) {
    const docs = [];
    const list = Array.isArray(photos) ? photos : [];
    for (let i = 0; i < list.length; i += 1) {
      const back = listingPhotoPayload(list[i]).back;
      if (!back) continue;
      docs.push({
        data: back,
        url: back,
        order: i,
        backOf: i,
        role: "back"
      });
    }
    return docs;
  }

  /**
   * File / Blob / dataURL を Storage へ上げて HTTPS downloadURL を返す。
   * uploadBytes / getDownloadURL / storageRef は呼び出し側から渡す。
   */
  async function uploadListingImage({
    storage,
    storageRef,
    uploadBytes,
    getDownloadURL,
    uid,
    postId,
    index,
    source,
    kind
  }) {
    if (!storage || typeof storageRef !== "function" || typeof uploadBytes !== "function" || typeof getDownloadURL !== "function") {
      throw new Error("Storage SDK が初期化されていません");
    }
    if (!uid || !postId) throw new Error("出品画像の保存先が不正です");

    let blob = null;
    let mime = "image/jpeg";
    if (source instanceof Blob) {
      blob = source;
      mime = source.type || mime;
    } else if (typeof source === "string" && source.startsWith("data:")) {
      blob = dataUrlToBlob(source);
      mime = (String(source).match(/:(.*?);/) || [])[1] || mime;
    } else if (typeof source === "string" && isHttpsImageUrl(source)) {
      return source;
    } else if (typeof source === "string" && source.startsWith("blob:")) {
      throw new Error("プレビュー用の一時URL（blob:）は保存できません。画像を選び直してください");
    }

    if (!blob || !blob.size) throw new Error("画像データが空です");

    const ext = extensionForMime(mime);
    const safeKind = kind === "thumb" ? "thumb" : "full";
    const path = `listing-photos/${uid}/${postId}/${safeKind}_${Number(index) || 0}.${ext}`;
    const ref = storageRef(storage, path);
    const contentType = mime || "image/jpeg";
    await uploadBytes(ref, blob, { contentType: contentType });
    const url = await getDownloadURL(ref);
    if (!isHttpsImageUrl(url)) throw new Error("画像URLの取得に失敗しました");
    return url;
  }

  async function withTimeout(promise, ms, label) {
    let timer = null;
    try {
      return await Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(label || ("timeout:" + ms))), ms);
        })
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function uploadListingPhotoSet(options) {
    const photo = options && options.photo;
    const payload = listingPhotoPayload(photo);
    if (!payload.full) throw new Error("保存できる画像データがありません");
    const timeoutMs = Math.max(800, Number(options && options.timeoutMs) || 2500);

    // 速度優先: full だけ上げて thumb にも流用（二重アップロードしない）
    const fullUrl = await withTimeout(uploadListingImage({
      ...options,
      index: options.index,
      source: payload.full,
      kind: "full"
    }), timeoutMs, "storage-upload-timeout");

    return { full: fullUrl, thumb: fullUrl };
  }

  window.ListingPersist = {
    isHttpsImageUrl,
    isDataImageUrl,
    isPersistableImageSrc,
    dataUrlToBlob,
    sanitizeFirestoreData,
    listingPhotoPayload,
    listingBackDocs,
    uploadListingImage,
    uploadListingPhotoSet,
    withTimeout
  };
})();
