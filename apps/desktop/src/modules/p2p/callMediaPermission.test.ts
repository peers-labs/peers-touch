// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CallMediaPermissionError,
  callMediaPermissionMessageKey,
  ensureCallMediaPermission,
} from './callMediaPermission';

function installMediaDevices(getUserMedia: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  });
}

function fakeStream() {
  const stop = vi.fn();
  return { getTracks: () => [{ stop }], stop };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ensureCallMediaPermission', () => {
  it('checks microphone before a voice call and releases the probe stream', async () => {
    const stream = fakeStream();
    const getUserMedia = vi.fn(async () => stream as unknown as MediaStream);
    installMediaDevices(getUserMedia);

    await expect(ensureCallMediaPermission('audio')).resolves.toBeUndefined();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(stream.stop).toHaveBeenCalledTimes(1);
  });

  it('checks microphone and camera separately for video and releases both probes', async () => {
    const micStream = fakeStream();
    const cameraStream = fakeStream();
    const getUserMedia = vi.fn()
      .mockResolvedValueOnce(micStream as unknown as MediaStream)
      .mockResolvedValueOnce(cameraStream as unknown as MediaStream);
    installMediaDevices(getUserMedia);

    await ensureCallMediaPermission('video');

    expect(getUserMedia).toHaveBeenNthCalledWith(1, { audio: true });
    expect(getUserMedia).toHaveBeenNthCalledWith(2, { video: true });
    expect(micStream.stop).toHaveBeenCalledOnce();
    expect(cameraStream.stop).toHaveBeenCalledOnce();
  });

  it('reports an exact microphone denial before checking the camera', async () => {
    const getUserMedia = vi.fn(async () => {
      throw new DOMException('denied', 'NotAllowedError');
    });
    installMediaDevices(getUserMedia);

    await expect(ensureCallMediaPermission('video')).rejects.toMatchObject({
      name: 'CallMediaPermissionError',
      failure: 'microphone-denied',
    });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(callMediaPermissionMessageKey(new CallMediaPermissionError('microphone-denied')))
      .toBe('chat.social.call.microphoneDenied');
  });

  it('reports an exact camera denial after microphone is granted', async () => {
    const micStream = fakeStream();
    const getUserMedia = vi.fn()
      .mockResolvedValueOnce(micStream as unknown as MediaStream)
      .mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    installMediaDevices(getUserMedia);

    await expect(ensureCallMediaPermission('video')).rejects.toMatchObject({
      failure: 'camera-denied',
    });
    expect(micStream.stop).toHaveBeenCalledOnce();
  });

  it('maps missing devices without calling them permission denials', async () => {
    const getUserMedia = vi.fn(async () => {
      throw new DOMException('missing', 'NotFoundError');
    });
    installMediaDevices(getUserMedia);

    await expect(ensureCallMediaPermission('audio')).rejects.toMatchObject({
      failure: 'microphone-unavailable',
    });
  });
});
