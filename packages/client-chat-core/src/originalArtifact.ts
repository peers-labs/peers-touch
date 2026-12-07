import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js/lib/zip-core-native.js';

export interface OriginalArtifactResource {
  path: string;
  name: string;
  mimeType: string;
  size: bigint;
  sha256: string;
  stationObjectRef: string;
}

export interface OriginalArtifactBundle {
  entryPath: string;
  sha256: string;
  resources: OriginalArtifactResource[];
}

export interface OriginalArtifactResourceBody {
  resource?: OriginalArtifactResource;
  body: Uint8Array;
}

export async function originalArtifactSHA(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

function originalPath(path: string): boolean {
  return !!path && !/[\\\0:]/.test(path) && !path.startsWith('/')
    && path.split('/').every(part => !!part && part !== '.' && part !== '..');
}

export async function originalBundleSHA(entrySHA: string, bundle: OriginalArtifactBundle): Promise<string> {
  const json = JSON.stringify({
    Entry: bundle.entryPath, SHA: entrySHA,
    Resources: bundle.resources.length ? bundle.resources.map(resource => ({
      Path: resource.path, MIME: resource.mimeType, SHA: resource.sha256, Size: Number(resource.size),
    })) : null,
  }).replace(/[<>&\u2028\u2029]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return originalArtifactSHA(new TextEncoder().encode(json));
}

/** The cache publishes entry and dependencies together, never a partial bundle. */
export async function verifyOriginalArtifact(
  entry: Uint8Array, size: bigint, sha256: string,
  bundle?: OriginalArtifactBundle, resources: OriginalArtifactResourceBody[] = [],
): Promise<void> {
  if (BigInt(entry.length) !== size || await originalArtifactSHA(entry) !== sha256) {
    throw new Error('ARTIFACT_ORIGINAL_INTEGRITY_MISMATCH');
  }
  if (!bundle) {
    if (resources.length) throw new Error('ARTIFACT_ORIGINAL_BUNDLE_MISMATCH');
    return;
  }
  if (!originalPath(bundle.entryPath) || entry.length > 8 * 1024 * 1024
    || bundle.resources.length > 128 || resources.length !== bundle.resources.length) {
    throw new Error('ARTIFACT_ORIGINAL_BUNDLE_MISMATCH');
  }
  let total = entry.length;
  const paths = new Set([bundle.entryPath]);
  for (let index = 0; index < bundle.resources.length; index++) {
    const expected = bundle.resources[index];
    const actual = resources[index]?.resource;
    if (!actual || !originalPath(expected.path) || paths.has(expected.path)
      || expected.name !== expected.path.split('/').pop()
      || actual.path !== expected.path || actual.name !== expected.name || actual.mimeType !== expected.mimeType
      || actual.size !== expected.size || actual.sha256 !== expected.sha256
      || actual.stationObjectRef !== expected.stationObjectRef || !actual.stationObjectRef) {
      throw new Error('ARTIFACT_ORIGINAL_DEPENDENCY_MISMATCH');
    }
    paths.add(expected.path);
    const bytes = resources[index].body;
    total += bytes.length;
    if (bytes.length > 8 * 1024 * 1024 || total > 16 * 1024 * 1024
      || BigInt(bytes.length) !== expected.size || await originalArtifactSHA(bytes) !== expected.sha256) {
      throw new Error('ARTIFACT_ORIGINAL_DEPENDENCY_INTEGRITY_MISMATCH');
    }
  }
  if (await originalBundleSHA(sha256, bundle) !== bundle.sha256) {
    throw new Error('ARTIFACT_ORIGINAL_BUNDLE_INTEGRITY_MISMATCH');
  }
}

/** Export exact originals with their relative paths; preview sanitization never changes these bytes. */
export async function exportOriginalArtifact(
  entry: Uint8Array, size: bigint, sha256: string, contentType: string,
  bundle?: OriginalArtifactBundle, resources: OriginalArtifactResourceBody[] = [],
): Promise<Blob> {
  await verifyOriginalArtifact(entry, size, sha256, bundle, resources);
  if (!bundle) return new Blob([new Uint8Array(entry)], { type: contentType || 'text/plain' });
  const writer = new ZipWriter(new Uint8ArrayWriter(), {
    useWebWorkers: false, dataDescriptor: false, bufferedWrite: true,
  });
  try {
    await writer.add(bundle.entryPath, new Uint8ArrayReader(new Uint8Array(entry)), { level: 0 });
    for (const original of resources) {
      await writer.add(original.resource!.path, new Uint8ArrayReader(new Uint8Array(original.body)), { level: 0 });
    }
    return new Blob([new Uint8Array(await writer.close())], { type: 'application/zip' });
  } catch (error) {
    await writer.close().catch(() => undefined);
    throw error;
  }
}
