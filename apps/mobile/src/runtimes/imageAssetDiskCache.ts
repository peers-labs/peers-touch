/**
 * Persistent binary cache for profile images, especially cover artwork.
 *
 * The regular avatar cache stores base64 data URLs inside localStorage with a
 * small size gate. Cover photos are frequently hundreds of kilobytes to
 * several megabytes, so they are silently skipped (or blow the ~5 MB
 * localStorage quota) and are re-downloaded through the station proxy on
 * every cold start / WebView realm recreation, producing the multi-second
 * blank cover reported on device.
 *
 * IndexedDB stores Blobs with a much larger quota and is available in the
 * Tauri WKWebView; the CSP already permits `blob:` image sources. Every entry
 * point is best-effort: when IndexedDB is missing, blocked, or fails (quota,
 * private mode), callers simply fall back to memory + network.
 */

const DB_NAME = 'peers-touch.image-assets';
const STORE_NAME = 'blobs';
const DB_VERSION = 1;

/**
 * Stable cache identity independent of transient query parameters. Station
 * resources are addressed by an OSS `key`; signed/rotating query strings must
 * not fragment the cache. Anything else uses the absolute URL.
 */
export function canonicalImageAssetKey(displayUrl: string): string {
  try {
    const url = new URL(displayUrl);
    if (url.pathname === '/sub-oss/file') {
      const key = url.searchParams.get('key')?.trim();
      if (key) return `oss:${key}`;
    }
  } catch {
    // Relative or malformed URLs fall through to the raw value.
  }
  return displayUrl;
}

export interface ImageBlobCache {
  get(key: string): Promise<Blob | null>;
  set(key: string, blob: Blob): Promise<void>;
}

/** Build a cache against an explicit IDB factory (tests / custom hosts). */
export function createImageBlobCache(factory: IDBFactory | undefined | null): ImageBlobCache | null {
  if (!factory) return null;
  let dbPromise: Promise<IDBDatabase | null> | null = null;

  const openDb = (): Promise<IDBDatabase | null> => {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      let request: IDBOpenDBRequest;
      try {
        request = factory.open(DB_NAME, DB_VERSION);
      } catch {
        resolve(null);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
    // A failed open must not poison later attempts in the same realm.
    dbPromise.catch(() => { dbPromise = null; });
    return dbPromise;
  };

  const requestOnce = <T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T | null> =>
    openDb().then(db => new Promise<T | null>((resolve) => {
      if (!db) { resolve(null); return; }
      try {
        const transaction = db.transaction(STORE_NAME, mode);
        const request = run(transaction.objectStore(STORE_NAME));
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => resolve(null);
        transaction.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    }));

  return {
    async get(key) {
      return requestOnce<Blob>('readonly', store => store.get(key) as IDBRequest<Blob>);
    },
    async set(key, blob) {
      await requestOnce<IDBValidKey>('readwrite', store => store.put(blob, key));
    },
  };
}

let singleton: ImageBlobCache | null | undefined;

/** Process-wide cache bound to the global IndexedDB; null when unavailable. */
export function imageBlobCache(): ImageBlobCache | null {
  if (singleton !== undefined) return singleton;
  const factory = typeof indexedDB !== 'undefined' ? indexedDB : undefined;
  singleton = createImageBlobCache(factory);
  return singleton;
}

/** Test helper: reset the cached singleton. */
export function resetImageBlobCacheForTest(): void {
  singleton = undefined;
}
