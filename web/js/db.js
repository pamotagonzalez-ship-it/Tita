/* Couche de stockage locale (IndexedDB) — remplace window.storage (spécifique à l'aperçu Claude.ai).
   Fournit une petite API clé/valeur persistante, utilisée par app.js et auth.js. */
(function (global) {
  const DB_NAME = "titanature_db";
  const DB_VERSION = 1;
  const STORE = "kv";

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function kvGet(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => reject(req.error);
    });
  }

  async function kvSet(key, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function kvListKeys(prefix) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAllKeys();
      req.onsuccess = () => {
        const all = req.result || [];
        resolve(prefix ? all.filter((k) => String(k).startsWith(prefix)) : all);
      };
      req.onerror = () => reject(req.error);
    });
  }

  // API compatible avec l'ancien window.storage(cloud) utilisé par le prototype :
  // get(key) -> {value} | null ; set(key, value) ; list(prefix) -> {keys:[]}
  global.localDB = {
    async get(key) {
      const value = await kvGet(key);
      return value === null || value === undefined ? null : { value };
    },
    async set(key, value) {
      await kvSet(key, value);
      return true;
    },
    async list(prefix) {
      const keys = await kvListKeys(prefix);
      return { keys };
    },
  };
})(window);
