/**
 * Shared Firestore init with IndexedDB persistence.
 * Both app-main.js and the index.html module must use this so initializeFirestore runs once.
 */
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

function useSingleTabPersistence() {
  try {
    const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent)
      || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone = navigator.standalone === true
      || window.matchMedia("(display-mode: standalone)").matches;
    return ios || standalone;
  } catch (error) {
    return false;
  }
}

export function getPersistentFirestore(app) {
  if (typeof window !== "undefined" && window.__mybiasFirestoreDb) {
    return window.__mybiasFirestoreDb;
  }
  let db;
  try {
    const tabManager = useSingleTabPersistence()
      ? persistentSingleTabManager({ forceOwnership: true })
      : persistentMultipleTabManager();
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager })
    });
  } catch (error) {
    db = getFirestore(app);
  }
  if (typeof window !== "undefined") window.__mybiasFirestoreDb = db;
  return db;
}
