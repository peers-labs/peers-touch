import { describe, expect, it, vi } from 'vitest';

import { createFileAPI } from './file.js';
import type { BridgeAdapter } from '../adapter.js';

function adapter(invoke: BridgeAdapter['invoke']): BridgeAdapter {
  return { name: 'fake', invoke, onEvent: () => () => {} };
}

describe('file.pick', () => {
  it('invokes file.pick with the provided options and returns picked files', async () => {
    const invoke = vi.fn(async () => ({
      files: [
        {
          name: 'cover.png',
          mimeType: 'image/png',
          sizeBytes: 12,
          path: 'picked/cover.png',
        },
      ],
    }));
    const files = createFileAPI(adapter(invoke));

    const result = await files.pick({ multiple: true, maxBytes: 1024, filters: [{ extensions: ['png'] }] });

    expect(invoke).toHaveBeenCalledWith('file.pick', {
      multiple: true,
      maxBytes: 1024,
      filters: [{ extensions: ['png'] }],
    });
    expect(result.files[0]).toMatchObject({ name: 'cover.png', path: 'picked/cover.png' });
  });

  it('defaults options to an empty object so the host shows all files', async () => {
    const invoke = vi.fn(async () => ({ files: [] }));
    const files = createFileAPI(adapter(invoke));

    const result = await files.pick();

    expect(invoke).toHaveBeenCalledWith('file.pick', {});
    expect(result.files).toEqual([]);
  });
});
