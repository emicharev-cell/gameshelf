// Almacén del navegador (IndexedDB) para quien tiene su estantería sin cuenta. Claves: 'catalog' y 'friends'.
const DB = 'gameshelf', T = 'kv';
let dbp = null;
const open = () => (dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(T);
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
}));
export async function get(key) {
  const db = await open();
  return new Promise((ok, no) => { const r = db.transaction(T).objectStore(T).get(key); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
}
export async function set(key, value) {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction(T, 'readwrite');
    value === undefined ? t.objectStore(T).delete(key) : t.objectStore(T).put(value, key);
    t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error || new Error('No queda espacio en este navegador.'));
  });
}
/** Pide al navegador que no borre estos datos por su cuenta cuando falte espacio. */
export const persist = () => navigator.storage?.persist?.().catch(() => false);
