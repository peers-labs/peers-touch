import { describe, expect, it, vi } from 'vitest';

import { canonicalImageAssetKey, createImageBlobCache } from './imageAssetDiskCache';

describe('canonicalImageAssetKey', () => {
  it('keys station OSS resources by the stable key and ignores query rotation', () => {
    const a = 'https://station.example/sub-oss/file?key=cover-123&token=aaa&expires=1';
    const b = 'https://station.example/sub-oss/file?expires=9&token=bbb&key=cover-123';
    expect(canonicalImageAssetKey(a)).toBe('oss:cover-123');
    expect(canonicalImageAssetKey(b)).toBe('oss:cover-123');
  });

  it('falls back to the full URL for non-OSS and malformed values', () => {
    expect(canonicalImageAssetKey('https://cdn.example/a.png')).toBe('https://cdn.example/a.png');
    expect(canonicalImageAssetKey('not a url')).toBe('not a url');
    expect(canonicalImageAssetKey('https://station.example/sub-oss/file')).toBe(
      'https://station.example/sub-oss/file',
    );
  });
});

describe('createImageBlobCache', () => {
  it('returns null without an IDB factory', () => {
    expect(createImageBlobCache(undefined)).toBeNull();
    expect(createImageBlobCache(null)).toBeNull();
  });

  it('degrades to null reads/writes when opening the database throws', async () => {
    const factory = {
      open: () => { throw new Error('blocked'); },
    } as unknown as IDBFactory;
    const cache = createImageBlobCache(factory);
    expect(cache).not.toBeNull();
    await expect(cache!.get('k')).resolves.toBeNull();
    await expect(cache!.set('k', new Blob(['x']))).resolves.toBeUndefined();
  });

  it('round-trips a blob through a minimal in-memory IDB fake', async () => {
    const store = new Map<string, Blob>();

    class FakeRequest<T> {
      onsuccess: ((event: unknown) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      result: T;
      constructor(result: T) { this.result = result; }
    }

    const objectStore = {
      get(key: string) {
        const request = new FakeRequest<Blob | undefined>(store.get(key));
        queueMicrotask(() => request.onsuccess?.({ target: request }));
        return request;
      },
      put(value: Blob, key: string) {
        store.set(key, value);
        const request = new FakeRequest<IDBValidKey>(key);
        queueMicrotask(() => request.onsuccess?.({ target: request }));
        return request;
      },
    };
    const transaction = { objectStore: () => objectStore };
    const db = {
      objectStoreNames: { contains: () => false },
      createObjectStore: () => objectStore,
      transaction: () => transaction,
    };
    const openRequest = {
      result: db,
      onupgradeneeded: null as null | ((event: unknown) => void),
      onsuccess: null as null | ((event: unknown) => void),
      onerror: null as null | ((event: unknown) => void),
      onblocked: null as null | ((event: unknown) => void),
    };
    const factory = {
      open: vi.fn(() => {
        queueMicrotask(() => {
          openRequest.onupgradeneeded?.({ target: openRequest });
          openRequest.onsuccess?.({ target: openRequest });
        });
        return openRequest;
      }),
    } as unknown as IDBFactory;

    const cache = createImageBlobCache(factory)!;
    const blob = new Blob(['cover-bytes'], { type: 'image/jpeg' });
    await cache.set('oss:cover-1', blob);
    const read = await cache.get('oss:cover-1');
    expect(read).toBe(blob);
    expect(read?.type).toBe('image/jpeg');
    expect(await cache.get('missing')).toBeNull();
  });
});
