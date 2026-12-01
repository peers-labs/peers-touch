// @vitest-environment jsdom
import { act, type ButtonHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatComposer } from './ChatComposer';

const input = vi.hoisted(() => ({
  reading: true,
  uploading: false,
  clear: vi.fn(),
  detach: vi.fn(),
  describe: vi.fn(() => []),
}));
const state = { sendOutcomes: {} };
vi.mock('../../store/socialChat', () => ({
  useSocialChatStore: Object.assign((select: (value: typeof state) => unknown) => select(state), {
    getState: () => state,
  }),
}));
vi.mock('./useActiveSocialChatStore', () => ({
  useActiveChatSettingsSlice: () => 'Cmd+Shift+A',
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../composer/useNativeFileDrop', () => ({ useNativeFileDrop: () => input.reading }));
vi.mock('./composer/useChatAttachmentDrafts', () => ({
  useChatAttachmentDrafts: () => ({
    drafts: [], readyAttachments: [], uploading: input.uploading, failed: false,
    addFiles: vi.fn(), getInputScope: () => 'conversation:epoch:0',
    appendPickedAttachment: vi.fn(), appendReadyAttachment: vi.fn(),
    clearDrafts: input.clear, removeDraft: vi.fn(), retryDraft: vi.fn(),
    describeDrafts: input.describe, stageAll: vi.fn(), detachDrafts: input.detach,
  }),
}));
vi.mock('./composer/useChatVoiceRecorder', () => ({
  useChatVoiceRecorder: () => ({ recording: false, elapsedSeconds: 0 }),
}));
vi.mock('./composer/useChatScreenshotCapture', () => ({
  useChatScreenshotCapture: () => ({ capturing: false, captureScreenshot: vi.fn() }),
}));
vi.mock('../../services/im-service', () => ({ imServiceV1: { messaging: {} } }));
vi.mock('../../services/desktop_api', () => ({ RustCommandException: class extends Error {} }));
vi.mock('../../ui/feedback', () => ({ notifyError: vi.fn() }));
vi.mock('../../kernel/frontendRuntimeProfiler', () => ({
  markTextInputIntent: vi.fn(), markTextInputVisible: vi.fn(), scheduleAfterPaint: vi.fn(),
}));
vi.mock('@peers-touch/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@peers-touch/ui')>();
  const { forwardRef: ref } = await import('react');
  const Wrapper = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    ...actual,
    Button: ({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) => (
      <button {...props}>{children}</button>
    ),
    IconButton: ({ children, availability, onActivate, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
      availability?: { kind: string };
      onActivate?: () => void;
    }) => (
      <button {...props} disabled={availability?.kind === 'disabled'} onClick={onActivate}>{children}</button>
    ),
    Icon: () => null, Popover: Wrapper, Tooltip: Wrapper,
    TextArea: ref<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
      (props, target) => <textarea {...props} ref={target} />,
    ),
  };
});

let root: Root | undefined;
let host: HTMLDivElement | undefined;
afterEach(async () => {
  if (root) await act(() => root?.unmount());
  host?.remove();
  root = undefined;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it.each(['button', 'enter'])('retains pending native input through %s submission', async action => {
  input.reading = true;
  input.uploading = false;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const onSend = vi.fn(async () => false);
  const render = () => act(() => root?.render(
    <ChatComposer activeConversationId="conversation" initialValue="text with pending file"
      editing={false} sending={false} onSend={onSend}
      onBlurInput={vi.fn()} onCancelEdit={vi.fn()} onCancelReply={vi.fn()} />,
  ));
  await render();
  const send = host.querySelector('[data-chat-send]') as HTMLButtonElement;
  const textarea = host.querySelector('textarea')!;
  expect(send).not.toBeNull();
  expect(send.disabled).toBe(true);
  await act(() => {
    if (action === 'button') send.click();
    else textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(onSend).not.toHaveBeenCalled();
  expect(input.clear).not.toHaveBeenCalled();
  expect(textarea.value).toBe('text with pending file');

  // Once input extraction ends, background staging alone remains nonblocking.
  input.reading = false;
  input.uploading = true;
  await render();
  expect(send.disabled).toBe(false);
  await act(() => send.click());
  expect(onSend).toHaveBeenCalledOnce();
});
