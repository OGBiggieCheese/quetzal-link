// ROM y partida guardadas en este dispositivo (IndexedDB).
const DB = 'quetzalLink';
const HISTORY = 20;
let dbPromise = null;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('files');
        req.result.createObjectStore('history', { autoIncrement: true });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const result = fn(t.objectStore(store));
    t.oncomplete = () => resolve(result && result.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const getFile = (key) => tx('files', 'readonly', (s) => s.get(key));
export const putFile = (key, value) => tx('files', 'readwrite', (s) => s.put(value, key));

// La versión anterior pasa al historial antes de sobrescribirla.
export async function putSave(bytes) {
  const previous = await getFile('save');
  if (previous && !sameBytes(previous.bytes, bytes)) {
    await tx('history', 'readwrite', (s) => {
      s.add(previous);
      const req = s.getAllKeys();
      req.onsuccess = () => req.result.slice(0, -HISTORY).forEach((k) => s.delete(k));
    });
  }
  await putFile('save', { bytes, date: Date.now() });
}

// Deja el dispositivo sin partida; la que había queda en el historial.
export async function removeSave() {
  const previous = await getFile('save');
  if (previous) await tx('history', 'readwrite', (s) => s.add(previous));
  await tx('files', 'readwrite', (s) => s.delete('save'));
}

// Copias de las partidas de los amigos, que guarda el anfitrión. Se conservan
// las últimas versiones de cada uno.
const FRIEND = 'friend:';
const FRIEND_VERSIONS = 5;

export async function putFriendSave(name, bytes) {
  const entry = await getFile(FRIEND + name);
  const versions = entry?.versions || [];
  if (versions[0] && sameBytes(versions[0].bytes, bytes)) return;
  versions.unshift({ bytes, date: Date.now() });
  await putFile(FRIEND + name, { name, versions: versions.slice(0, FRIEND_VERSIONS) });
}

export async function friendSaves() {
  return (await tx('files', 'readonly', (s) => s.getAll(IDBKeyRange.bound(FRIEND, `${FRIEND}￿`)))) || [];
}

// Copia en el disco del PC que ejecuta server.js. En un hosting estático no existe.
const backupUrl = (player) => `api/save?player=${encodeURIComponent(player)}`;

export async function backupToPc(player, bytes) {
  try {
    const res = await fetch(backupUrl(player), {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes,
      keepalive: false,
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

export async function fetchFromPc(player) {
  try {
    const res = await fetch(backupUrl(player), { cache: 'no-store' });
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  } catch (_) {
    return null;
  }
}

export async function history() {
  const list = await tx('history', 'readonly', (s) => s.getAll());
  return (list || []).reverse();
}

export function sameBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Una memoria sin usar está entera a 0xFF o a 0x00: nunca debe pisar una partida.
export function isBlank(bytes) {
  return !bytes || bytes.every((b) => b === 0xff) || bytes.every((b) => b === 0);
}

// FNV-1a: sirve para comprobar que todos usan la misma ROM.
// (crypto.subtle no existe al abrir por http desde la red local.)
export function fingerprint(bytes) {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619);
  return `${(h >>> 0).toString(16)}-${bytes.length}`;
}
