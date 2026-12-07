import { describe, expect, it } from 'vitest';
import { readNativeAccountFiles } from '@peers-touch/ui-composite/ai-provider-settings';

const allowed = ['codex/auth.json', 'codex/config.toml'];
describe('native account input custody', () => {
  it('preserves binary bytes and maps filenames to approved paths', async () => {
    const result = await readNativeAccountFiles([new File([new Uint8Array([0, 128, 255])], 'auth.json')], allowed);
    expect(result).toEqual([{ path: 'codex/auth.json', content: 'AID/' }]);
  });
  it('rejects host paths, session files and ambiguous adapter names', async () => {
    for (const name of ['/home/user/auth.json', '../auth.json', 'session.json']) {
      await expect(readNativeAccountFiles([new File(['x'], name)], allowed)).rejects.toMatchObject({ reason: 'unsupported' });
    }
    await expect(readNativeAccountFiles([new File(['x'], 'auth.json')], ['a/auth.json', 'b/auth.json'])).rejects.toMatchObject({ reason: 'unsupported' });
  });
  it('rejects duplicates before reading bytes', async () => {
    const file = new File(['x'], 'auth.json');
    await expect(readNativeAccountFiles([file, file], allowed)).rejects.toMatchObject({ reason: 'duplicate' });
  });
  it('rejects empty input and files over the server bounds', async () => {
    await expect(readNativeAccountFiles([], allowed)).rejects.toMatchObject({ reason: 'empty' });
    await expect(readNativeAccountFiles([new File([], 'auth.json')], allowed)).rejects.toMatchObject({ reason: 'empty' });
    await expect(readNativeAccountFiles([new File([new Uint8Array(256 * 1024 + 1)], 'auth.json')], allowed)).rejects.toMatchObject({ reason: 'size' });
    const paths = ['a', 'b', 'c'];
    await expect(readNativeAccountFiles(paths.map((name) => new File([new Uint8Array(200 * 1024)], name)), paths)).rejects.toMatchObject({ reason: 'size' });
  });
  it('reports unreadable files without returning a partial account', async () => {
    const file = new File(['x'], 'auth.json');
    Object.defineProperty(file, 'arrayBuffer', { value: () => Promise.reject(new Error('fixture read failed')) });
    await expect(readNativeAccountFiles([file], allowed)).rejects.toMatchObject({ reason: 'read' });
  });
});
