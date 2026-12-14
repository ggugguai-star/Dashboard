// Keep media out of the dashboard state, its backups and the assistant's inputs.
let opening;
function database() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open('dashboard-albums', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('photos');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onclose = db.onversionchange = () => { db.close(); opening = null; };
        resolve(db);
      };
    }).catch(error => { opening = null; throw error; });
  }
  return opening;
}

export async function albumKey(widgetId, email) {
  const bytes = new TextEncoder().encode(email.trim().toLowerCase());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [widgetId, Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')];
}

// A put may succeed before the transaction hits its quota. Publish only on commit.
async function transact(mode, action, signal) {
  const db = await database();
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('photos', mode);
    const request = action(tx.objectStore('photos'));
    const abort = () => {
      try { tx.abort(); } catch (error) {
        if (error.name !== 'InvalidStateError') throw error; // Already committed.
      }
    };
    signal?.addEventListener('abort', abort, {once:true});
    tx.oncomplete = tx.onabort = () => {
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted || tx.error || request.error) reject(signal?.reason || tx.error || request.error);
      else resolve(request.result);
    };
  });
}

export function readAlbum(key, signal) {
  return transact('readonly', store => store.get(key), signal);
}

export function writeAlbum(key, photos, signal) {
  return transact('readwrite', store => photos.length ? store.put(photos, key) : store.delete(key), signal);
}

export function eraseAlbums(widgetId) {
  // Array keys sort after strings, so the upper bound includes every account hash.
  return transact('readwrite', store => widgetId === undefined
    ? store.clear() : store.delete(IDBKeyRange.bound([widgetId], [widgetId, []])));
}
