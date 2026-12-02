/** Bound allocations before decoding local Portal fixture inputs. */
import type { ArtifactRef } from './search-replay.types';
import { admitReplay } from './search-replay';
import { prepareCommonFixture, prepareOriginalReplay } from './search-replay-common';
import { decodeSearchTransport } from './search-replay-transport';
import { artifactKey } from './search-replay-artifacts';
import { artifactRefSchema } from './search-replay-schema';

export async function readBoundedBytes(response: Response, maximum: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.ok || !response.body) throw new Error('CAPTURE_UNAVAILABLE');
  const advertised = Number(response.headers.get('content-length') ?? 0);
  if (advertised > maximum) {
    await response.body.cancel();
    throw new Error('OVER_BUDGET');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maximum) {
        await reader.cancel();
        throw new Error('OVER_BUDGET');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export function fixtureUrl(path: string, root: string | undefined, origin: string): URL {
  const url = new URL(path, origin);
  const decoded = decodeURIComponent(url.pathname);
  if (!root || url.origin !== origin || !decoded.startsWith(`/@fs/${root}/.local/`)
    || url.search || url.hash || /[\\]/.test(decoded)
    || decoded.split('/').some(part => part === '..' || part === '.')) throw new Error('CAPTURE_PATH_DENIED');
  return url;
}

/** The manifest's optional artifactRoot is a transport directory for original
 * ArtifactRefs, never another source of fixture text or Native authority.
 */
export async function loadNativeReplay(
  manifestPath: string, root: string | undefined, origin: string, signal: AbortSignal,
) {
  const get = async (path: string, maximum: number) => readBoundedBytes(
    await fetch(fixtureUrl(path, root, origin), { signal }), maximum,
  );
  const manifest = JSON.parse(new TextDecoder().decode(await get(manifestPath, 4096)));
  const keys = manifest && typeof manifest === 'object' && !Array.isArray(manifest)
    ? Object.keys(manifest).sort().join(',') : '';
  if (!['fixtureKind,path,sha256', 'artifactRoot,fixtureKind,path,sha256',
    'artifactRoot,fixtureKind,path,reportRef,sha256'].includes(keys)
    || manifest.fixtureKind !== 'synthetic-acceptance' || typeof manifest.path !== 'string'
    || typeof manifest.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(manifest.sha256)
    || manifest.artifactRoot !== undefined && typeof manifest.artifactRoot !== 'string') {
    throw new Error('INVALID_CAPTURE_MANIFEST');
  }
  const bytes = await get(manifest.path, 8 * 1024 * 1024);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(value => value.toString(16).padStart(2, '0')).join('');
  if (hash !== manifest.sha256) throw new Error('CAPTURE_DIGEST_MISMATCH');
  const readArtifact = async (ref: ArtifactRef) => {
    if (!manifest.artifactRoot) throw new Error('COMMON_ARTIFACT_ROOT_REQUIRED');
    const base = fixtureUrl(manifest.artifactRoot, root, origin);
    if (!base.pathname.endsWith('/')) throw new Error('INVALID_COMMON_ARTIFACT_ROOT');
    return get(new URL(ref.path, base).href, 8 * 1024 * 1024);
  };
  let prepared;
  if (manifest.reportRef !== undefined) {
    artifactRefSchema(manifest.reportRef, 'original report reference');
    const ref = manifest.reportRef as ArtifactRef;
    const base = fixtureUrl(manifest.artifactRoot, root, origin);
    if (!base.pathname.endsWith('/') || new URL(ref.path, base).href
      !== fixtureUrl(manifest.path, root, origin).href || ref.sha256 !== manifest.sha256) {
      throw new Error('ORIGINAL_REPORT_PATH_MISMATCH');
    }
    prepared = await prepareOriginalReplay(ref, candidate => artifactKey(candidate) === artifactKey(ref)
      ? Promise.resolve(bytes) : readArtifact(candidate));
  } else {
    const value = decodeSearchTransport(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    prepared = await prepareCommonFixture(value, readArtifact);
  }
  const input = admitReplay(prepared);
  if (!('identity' in input)) throw new Error('NATIVE_CAPTURE_REQUIRED');
  return input;
}
