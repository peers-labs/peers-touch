// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';

import { useChatScreenshotCapture } from './useChatScreenshotCapture';
import { RustCommandException } from '../../../services/desktop_api';

const captureAttachmentSource = vi.fn();
const onCaptured = vi.fn();
const onFailed = vi.fn();

vi.mock('../../../services/im-service', () => ({
  imServiceV1: { messaging: { captureAttachmentSource: (...args: unknown[]) => captureAttachmentSource(...args) } },
}));

vi.mock('../useActiveSocialChatStore', () => ({
  useActiveChatSettingsSlice: (select: (s: { chatScreenshotShortcut: string }) => unknown) =>
    select({ chatScreenshotShortcut: 'Mod+Shift+A' }),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => undefined),
}));

let root: Root;
let host: HTMLDivElement;
let api: { capture: () => Promise<void> };

function Harness() {
  const hook = useChatScreenshotCapture({
    conversationId: 'c1',
    disabled: false,
    editing: false,
    enabled: true,
    onCaptured,
    onFailed,
  });
  api = { capture: hook.captureScreenshot };
  return null;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  api = { capture: async () => undefined };
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => {
    root.render(createElement(Harness));
  });
}

function commandError(reason: string) {
  return new RustCommandException('messaging_capture_attachment_source', {
    code: 'INVALID_ARGUMENT',
    message: 'screenshot capture cancelled',
    details: { reason },
  } as never);
}

describe('useChatScreenshotCapture cancel handling', () => {
  it('stays silent when the user dismisses the capture selection', async () => {
    captureAttachmentSource.mockRejectedValue(commandError('capture_cancelled'));
    await mount();
    await act(async () => { await api.capture(); });
    expect(onCaptured).not.toHaveBeenCalled();
    expect(onFailed).not.toHaveBeenCalled();
  });

  it('surfaces permission/display failures', async () => {
    captureAttachmentSource.mockRejectedValue(commandError('capture_permission_or_display_failed'));
    await mount();
    await act(async () => { await api.capture(); });
    expect(onFailed).toHaveBeenCalledWith('capture_permission_or_display_failed');
  });

  it('appends the captured attachment without any failure callback', async () => {
    const attachment = {
      filePath: '/tmp/x.png', filename: 'Screenshot.png', mimeType: 'image/png',
    };
    captureAttachmentSource.mockResolvedValue(attachment);
    await mount();
    await act(async () => { await api.capture(); });
    expect(onCaptured).toHaveBeenCalledWith(attachment);
    expect(onFailed).not.toHaveBeenCalled();
  });
});
