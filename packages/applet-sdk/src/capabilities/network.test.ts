import { describe, expect, it, vi } from 'vitest';

import { createNetworkAPI } from './network.js';
import type { BridgeAdapter } from '../adapter.js';

function adapter(invoke: BridgeAdapter['invoke']): BridgeAdapter {
  return { name: 'fake', invoke, onEvent: () => () => {} };
}

describe('network.uploadBinary', () => {
  it('invokes network.uploadBinary with camelCase multipart options', async () => {
    const invoke = vi.fn(async () => ({ status: 200, headers: {}, body: { allowed: true } }));
    const network = createNetworkAPI(adapter(invoke));

    const result = await network.uploadBinary({
      service: 'gateway',
      path: '/oss/upload',
      filePath: 'picked/abc-cover.png',
      bucketId: 'bucket-1',
      visibility: 'public',
      fileName: 'cover.png',
      mimeType: 'image/png',
    });

    expect(invoke).toHaveBeenCalledWith('network.uploadBinary', {
      service: 'gateway',
      path: '/oss/upload',
      filePath: 'picked/abc-cover.png',
      bucketId: 'bucket-1',
      visibility: 'public',
      fileName: 'cover.png',
      mimeType: 'image/png',
    });
    expect(result.status).toBe(200);
  });
});
