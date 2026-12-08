const DB_NAME = "kpop-dino-vector-cache";
const DB_VERSION = 1;
const VECTOR_STORE = "vectors";
const META_STORE = "meta";
const VECTOR_DIMENSION = 768;

let dbPromise;
const memoryVectors = new Map();
const memoryMeta = new Map();

export function encodeDinoVector(vector) {
  if ((!Array.isArray(vector) && !ArrayBuffer.isView(vector)) || vector.length !== VECTOR_DIMENSION) {
    return "";
  }
  let norm = 0;
  for (let i = 0; i < VECTOR_DIMENSION; i++) {
    const value = Number(vector[i]);
    if (!Number.isFinite(value)) return "";
    norm += value * value;
  }
  if (!Number.isFinite(norm) || norm <= 0) return "";
  const scale = 1 / Math.sqrt(norm);
  const bytes = new Uint8Array(VECTOR_DIMENSION);
  for (let i = 0; i < VECTOR_DIMENSION; i++) {
    const value = Number(vector[i]) * scale;
    bytes[i] = Math.round(Math.max(-1, Math.min(1, value)) * 127) & 0xff;
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function decodeDinoVector(value) {
  if (typeof value === "string") {
    try {
      const binary = atob(value);
      if (binary.length !== VECTOR_DIMENSION) return null;
      const vector = new Array(VECTOR_DIMENSION);
      let norm = 0;
      for (let i = 0; i < VECTOR_DIMENSION; i++) {
        const byte = binary.charCodeAt(i);
        const signed = byte > 127 ? byte - 256 : byte;
        const component = signed / 127;
        vector[i] = component;
        norm += component * component;
      }
      if (!Number.isFinite(norm) || norm <= 0) return null;
      const scale = 1 / Math.sqrt(norm);
      return vector.map((component) => component * scale);
    } catch {
      return null;
    }
  }

  const raw = Array.isArray(value) || ArrayBuffer.isView(value)
    ? value
    : value?.embeddingQ || value?.vectorQ
      ? (value.embeddingQ || value.vectorQ)
      : value?.embedding || value?.vector;
  if (raw !== value) return decodeDinoVector(raw);
  if ((!Array.isArray(raw) && !ArrayBuffer.isView(raw)) || raw.length !== VECTOR_DIMENSION) return null;

  const vector = new Array(VECTOR_DIMENSION);
  let norm = 0;
  for (let i = 0; i < VECTOR_DIMENSION; i++) {
    const component = Number(raw[i]);
    if (!Number.isFinite(component)) return null;
    vector[i] = component;
    norm += component * component;
  }
  if (!Number.isFinite(norm) || norm <= 0) return null;
  const scale = 1 / Math.sqrt(norm);
  return vector.map((component) => component * scale);
}

function openDatabase() {
  if (dbPromise) return dbPromise;
  if (!("indexedDB" in globalThis)) return Promise.resolve(null);
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(VECTOR_STORE)) {
        const store = db.createObjectStore(VECTOR_STORE, { keyPath: "cardId" });
        store.createIndex("ownerUid", "ownerUid", { unique: false });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
    request.onblocked = () => reject(new Error("IndexedDB upgrade is blocked"));
  }).catch((error) => {
    console.warn("DINO vector IndexedDB unavailable; using session memory:", error);
    return null;
  });
  return dbPromise;
}

function runTransaction(db, storeName, mode, action) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    let result;
    try {
      result = action(store);
    } catch (error) {
      reject(error);
      return;
    }
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error || new Error("IndexedDB transaction failed"));
    transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction aborted"));
  });
}

export async function loadDinoVectorEntries() {
  const db = await openDatabase();
  if (!db) return [...memoryVectors.values()];
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(VECTOR_STORE, "readonly");
    const request = transaction.objectStore(VECTOR_STORE).getAll();
    request.onsuccess = () => {
      memoryVectors.clear();
      for (const entry of request.result || []) {
        if (entry?.cardId && decodeDinoVector(entry.vectorQ)) {
          memoryVectors.set(entry.cardId, entry);
        }
      }
    };
    transaction.oncomplete = () => resolve([...memoryVectors.values()]);
    transaction.onerror = () => reject(transaction.error || new Error("IndexedDB vector read failed"));
    transaction.onabort = () => reject(transaction.error || new Error("IndexedDB vector read aborted"));
  });
}

export async function putDinoVectorEntry(entry) {
  const cardId = String(entry?.cardId || "");
  const vectorQ = entry?.vectorQ || encodeDinoVector(entry?.vector);
  if (!cardId || !decodeDinoVector(vectorQ)) {
    throw new Error("Invalid DINO vector cache entry");
  }
  const record = { ...entry, cardId, vectorQ };
  delete record.vector;
  memoryVectors.set(cardId, record);
  const db = await openDatabase();
  if (db) await runTransaction(db, VECTOR_STORE, "readwrite", (store) => store.put(record));
  return record;
}

export async function deleteDinoVectorEntry(cardId) {
  const id = String(cardId || "");
  if (!id) return;
  memoryVectors.delete(id);
  const db = await openDatabase();
  if (db) await runTransaction(db, VECTOR_STORE, "readwrite", (store) => store.delete(id));
}

export async function getDinoVectorMeta(key) {
  const id = String(key || "");
  if (memoryMeta.has(id)) return memoryMeta.get(id);
  const db = await openDatabase();
  if (!db) return memoryMeta.get(id);
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(META_STORE, "readonly");
    const request = transaction.objectStore(META_STORE).get(id);
    request.onsuccess = () => {
      const value = request.result?.value;
      memoryMeta.set(id, value);
      resolve(value);
    };
    request.onerror = () => reject(request.error || new Error("IndexedDB metadata read failed"));
  });
}

export async function setDinoVectorMeta(key, value) {
  const id = String(key || "");
  if (!id) return;
  memoryMeta.set(id, value);
  const db = await openDatabase();
  if (db) await runTransaction(db, META_STORE, "readwrite", (store) => store.put({ key: id, value }));
}
