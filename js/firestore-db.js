/**
 * Shared Firestore init with IndexedDB persistence.
 * Both app-main.js and the index.html module must use this so initializeFirestore runs once.
 */
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

export function getPersistentFirestore(app) {
  if (typeof window !== "undefined" && window.__mybiasFirestoreDb) {
    return window.__mybiasFirestoreDb;
  }
  let db;
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      })
    });
  } catch (error) {
    // Already initialized in this page (second module) — reuse the existing instance.
    db = getFirestore(app);
  }
  if (typeof window !== "undefined") window.__mybiasFirestoreDb = db;
  return db;
}
