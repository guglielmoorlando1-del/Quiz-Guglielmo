/* Archivio sul dispositivo (IndexedDB). Se il browser lo nega, si lavora in memoria e l'app avvisa. */
const TABELLE = ['schede', 'prove', 'media'];
let db = null;
const mem = { schede: new Map(), prove: new Map(), media: new Map() };
export let stabile = false;
export async function apri() {
  try {
    db = await new Promise((ok, no) => {
      const r = indexedDB.open('fattmastro', 1);
      r.onupgradeneeded = () => TABELLE.forEach((t) => r.result.createObjectStore(t, { keyPath: 'id' }));
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onblocked = () => no(new Error('bloccato'));
    });
    db.onversionchange = () => { db.close(); db = null; };
    stabile = true;
  } catch { db = null; }
}
const fai = (t, modo, f) => new Promise((ok, no) => {
  const x = db.transaction(t, modo), r = f(x.objectStore(t));
  x.oncomplete = () => ok(r?.result); x.onerror = () => no(x.error); x.onabort = () => no(x.error || new Error('annullato'));
});
export const tutti = (t) => (db ? fai(t, 'readonly', (s) => s.getAll()) : Promise.resolve([...mem[t].values()]));
export const leggi = (t, id) => (db ? fai(t, 'readonly', (s) => s.get(id)) : Promise.resolve(mem[t].get(id)));
export const metti = (t, v) => (db ? fai(t, 'readwrite', (s) => s.put(v)) : Promise.resolve(mem[t].set(v.id, v)));
export const togli = (t, id) => (db ? fai(t, 'readwrite', (s) => s.delete(id)) : Promise.resolve(mem[t].delete(id)));
export const nota = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('fattmastro-' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('fattmastro-' + k, JSON.stringify(v)); } catch { /* memoria piena o navigazione privata */ } },
};
