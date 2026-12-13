const maxBytes = 128 * 1024 * 1024;
const maxEntries = 512;

type Asset = { url: string; etag: string; body: Blob };
type Usage = { url: string; etag: string; bytes: number; lastUsed: number };

let connection: Promise<IDBDatabase | null> | undefined;

function database() {
  return connection ??= new Promise<IDBDatabase | null>(resolve => {
    const request = indexedDB.open('live2d-assets', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('assets', { keyPath: 'url' });
      request.result.createObjectStore('usage', { keyPath: 'url' });
    };
    request.onerror = () => resolve(null);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        connection = undefined;
      };
      db.onclose = () => { connection = undefined; };
      resolve(db);
    };
  }).catch(() => null);
}

function read(db: IDBDatabase, url: string) {
  return new Promise<Asset | undefined>((resolve, reject) => {
    const request = db.transaction('assets').objectStore('assets').get(url);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function markUsed(db: IDBDatabase, asset: Asset, insert: boolean) {
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['usage', 'assets'], 'readwrite');
    const usage = transaction.objectStore('usage');
    const assets = transaction.objectStore('assets');
    const next: Usage = { url: asset.url, etag: asset.etag, bytes: asset.body.size, lastUsed: Date.now() };
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);

    if (!insert) {
      const request = usage.get(asset.url);
      request.onsuccess = () => {
        // Another tab can evict or replace the entry while revalidation is in flight.
        if (request.result?.etag === asset.etag) usage.put(next);
      };
      return;
    }

    // Only scan metadata. Keep eviction and the new write in a single transaction across tabs.
    const request = usage.getAll();
    request.onsuccess = () => {
      const entries: Usage[] = request.result.filter((entry: Usage) => entry.url !== asset.url);
      let bytes = entries.reduce((sum, entry) => sum + entry.bytes, next.bytes);
      let count = entries.length + 1;
      entries.sort((a, b) => a.lastUsed - b.lastUsed);
      for (const entry of entries) {
        if (bytes <= maxBytes && count <= maxEntries) break;
        usage.delete(entry.url);
        assets.delete(entry.url);
        bytes -= entry.bytes;
        count--;
      }
      assets.put(asset);
      usage.put(next);
    };
  });
}

export async function fetchCachedAsset(url: string, lease: string, signal: AbortSignal) {
  const db = await database();
  const cached = db ? await read(db, url).catch(() => undefined) : undefined;
  const headers = new Headers({ 'x-live2d-preview': lease });
  if (cached) headers.set('if-none-match', cached.etag);
  const options: RequestInit = { signal, headers, cache: 'no-store' };
  const response = await fetch(url, options);

  if (db && cached && response.status === 304) {
    // A current, authorized preview must validate the resource before we can read its cached body.
    await markUsed(db, cached, false).catch(() => {});
    signal.throwIfAborted();
    return new Response(cached.body, { headers: { etag: cached.etag } });
  }

  const etag = response.headers.get('etag');
  if (!db || response.status !== 200 || !etag) return response;

  const body = await response.blob();
  signal.throwIfAborted();
  if (body.size <= maxBytes) await markUsed(db, { url, etag, body }, true).catch(() => {});
  signal.throwIfAborted();
  return new Response(body, { headers: { etag } });
}
