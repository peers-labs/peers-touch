import type { NativeAccountInput } from './settings.types';

export class NativeAccountInputError extends Error {
  constructor(public readonly reason: 'unsupported' | 'duplicate' | 'size' | 'empty' | 'read') {
    super(reason);
  }
}

/** Match locally chosen names to server-approved paths; never accept a host path. */
export async function readNativeAccountFiles(
  files: readonly File[], allowedPaths: readonly string[],
): Promise<NativeAccountInput['files']> {
  if (files.length === 0) throw new NativeAccountInputError('empty');
  if (files.length > 8) throw new NativeAccountInputError('size');
  const names = new Map<string, string[]>();
  for (const path of allowedPaths) {
    const name = path.split('/').pop() || '';
    names.set(name, [...(names.get(name) || []), path]);
  }
  const seen = new Set<string>();
  let total = 0;
  const selected = files.map((file) => {
    const paths = names.get(file.name);
    if (!paths || paths.length !== 1) throw new NativeAccountInputError('unsupported');
    if (seen.has(paths[0])) throw new NativeAccountInputError('duplicate');
    if (!file.size) throw new NativeAccountInputError('empty');
    total += file.size;
    if (file.size > 256 * 1024 || total > 512 * 1024) throw new NativeAccountInputError('size');
    seen.add(paths[0]);
    return { file, path: paths[0] };
  });
  const result: NativeAccountInput['files'] = [];
  for (const { file, path } of selected) {
    let bytes: Uint8Array;
    try { bytes = new Uint8Array(await file.arrayBuffer()); }
    catch { throw new NativeAccountInputError('read'); }
    if (bytes.length !== file.size) throw new NativeAccountInputError('read');
    // Chunked conversion avoids the argument limit and preserves arbitrary bytes.
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    result.push({ path, content: btoa(binary) });
  }
  return result;
}
