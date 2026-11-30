/** Bound allocations before decoding local Portal fixture inputs. */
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
