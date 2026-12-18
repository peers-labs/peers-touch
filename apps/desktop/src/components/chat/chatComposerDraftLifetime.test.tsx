// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { UIProvider } from '@peers-touch/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatMessageArea } from './ChatMessageArea';
import type { ChatMessage } from '@/components/chat/message/chatMessageModel';

const harness = vi.hoisted(() => {
  const sendFriendMessage = vi.fn();
  const sendGroupMessage = vi.fn();
  const editFriendMessage = vi.fn();
  const editGroupMessage = vi.fn();
  const notifyError = vi.fn();
  const state = {
    activeTab: 'friend' as 'friend' | 'group',
    activeSessionUlid: 'A',
    activeGroupUlid: 'A',
    currentUserPtid: 'self',
    messages: {} as Record<string, ChatMessage[]>,
    groups: [], groupMembers: {}, groupSecurityState: {},
    conversationLocalState: {}, conversationBackgroundPreviews: {},
    messageHasMore: {}, messageLoadingMore: {},
    peerOnline: {}, typingPeers: {}, threadCounts: {},
    reactions: {}, pinnedMessages: {}, optimisticOutbound: {},
    sendOutcomes: {}, showDetail: false, encryptionEnabled: false,
    scrollToMessageUlid: null,
    loadMessages: vi.fn(),
    loadGroupMembers: vi.fn().mockResolvedValue(undefined),
    markFriendRead: vi.fn().mockResolvedValue(undefined),
    markGroupRead: vi.fn().mockResolvedValue(undefined),
    reconcileOptimisticOutbound: vi.fn(),
    getOptimisticOutbound: () => [],
    getIMConversations: () => ['A', 'B'].flatMap(id => ['friend', 'group'].map(kind => ({
      id, kind, title: id, peerPtid: `peer-${id}`, selfDirect: true,
    }))),
    getIMMessages: (_kind: string, id: string) => state.messages[id] ?? [],
    getIMThreadMessages: () => [],
    getIMSenderProfile: () => ({}),
    isAutomatedConversation: () => false,
    sendFriendMessage, sendGroupMessage, editFriendMessage, editGroupMessage,
    addOptimisticOutbound: vi.fn(),
    patchOptimisticOutbound: vi.fn(),
  };
  return {
    state, sendFriendMessage, sendGroupMessage, editFriendMessage, editGroupMessage, notifyError,
    localAttachments: [] as { localId: string; filename: string; mimeType: string; size: number;
      previewUrl: null; ownsPreviewUrl: boolean; isImage: boolean }[],
    stageAll: vi.fn(),
    detachDrafts: vi.fn(), clearDrafts: vi.fn(),
    realAttachments: false,
    stageAttachmentSource: vi.fn(),
    discardAttachmentSource: vi.fn().mockResolvedValue(undefined),
    revokeObjectURL: vi.fn(),
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/components/chat/useActiveSocialChatStore', () => ({
  useActiveSocialChatSlice: (select: (state: typeof harness.state) => unknown) => select(harness.state),
  useActiveSocialChatStore: (select: (state: typeof harness.state) => unknown) => select(harness.state),
  useActiveChatFederationSlice: (select: (state: { actorStationEntries: object }) => unknown) =>
    select({ actorStationEntries: {} }),
  useActiveChatSettingsSlice: (select: (state: { chatScreenshotShortcut: string }) => unknown) =>
    select({ chatScreenshotShortcut: 'disabled' }),
}));
vi.mock('@/store/socialChat', () => ({
  useSocialChatStore: Object.assign(
    (select: (state: typeof harness.state) => unknown) => select(harness.state),
    { getState: () => harness.state },
  ),
}));
vi.mock('@/store/cryptoStore', () => ({
  useCryptoStore: () => 'idle',
}));
vi.mock('@/store/federation', () => ({ resolveFederationStationName: () => '' }));
vi.mock('@/store/stationConnection', () => ({
  useLocalStationConnection: () => ({}), resolveConversationStationChip: () => null,
}));
vi.mock('@/services/desktop_api', () => ({
  api: { messagingTypingSend: vi.fn().mockResolvedValue(undefined) },
  RustCommandException: class extends Error {},
}));
vi.mock('@/services/im-service', () => ({ imServiceV1: { messaging: {
  stageAttachmentSource: harness.stageAttachmentSource,
  discardAttachmentSource: harness.discardAttachmentSource,
} } }));
vi.mock('@/services/errorMappings/chatErrorMapping', () => ({
  mapChatError: (error: Error) => ({ message: error.message }),
}));
vi.mock('@/services/errorPresenter', () => ({
  errorMessage: (error: Error) => error.message, presentError: vi.fn(),
}));
vi.mock('@/utils/logger', () => ({
  log: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/ui/feedback', () => ({ notifyError: harness.notifyError, notifySuccess: vi.fn() }));
vi.mock('@/modules/p2p/callP2p', () => ({ callP2p: {} }));
vi.mock('@/modules/groupCall', () => ({ groupCallManager: {} }));
vi.mock('@/components/shared/oss/useOssAttachmentUrl', () => ({ useOssAttachmentUrl: () => undefined }));
vi.mock('@/components/chat/SearchMessagesModal', () => ({ SearchMessagesModal: () => null }));
vi.mock('@/components/chat/ForwardPickerModal', () => ({ ForwardPickerModal: () => null }));
vi.mock('@/components/chat/ChatDeleteConfirmOverlay', () => ({ ChatDeleteConfirmOverlay: () => null }));
vi.mock('@/components/chat/message/OptimisticOutboundStack', () => ({ OptimisticOutboundStack: () => null }));
vi.mock('@/components/chat/message/TypingIndicator', () => ({ TypingIndicator: () => null }));
vi.mock('@/components/chat/message/ChatMessageTimeline', () => ({
  ChatMessageTimeline: ({ messages, onEdit, onReply }: {
    messages: ChatMessage[]; onEdit: (message: ChatMessage) => void; onReply: (id: string) => void;
  }) => <div>{messages.map(message => <div key={message.ulid}>
    <button data-testid={`edit-${message.ulid}`} onClick={() => onEdit(message)}>Edit</button>
    <button data-testid={`reply-${message.ulid}`} onClick={() => onReply(message.ulid)}>Reply</button>
  </div>)}</div>,
}));
vi.mock('@/components/chat/composer/useChatAttachmentDrafts', async importOriginal => {
  const actual = await importOriginal<typeof import('@/components/chat/composer/useChatAttachmentDrafts')>();
  return { ...actual, useChatAttachmentDrafts: (options: Parameters<typeof actual.useChatAttachmentDrafts>[0]) =>
    harness.realAttachments ? actual.useChatAttachmentDrafts(options) : ({
    drafts: [], readyAttachments: [], uploading: false, failed: false,
    getInputScope: () => options.conversationId,
    addFiles: vi.fn(), appendPickedAttachment: vi.fn(), appendReadyAttachment: vi.fn(),
    removeDraft: vi.fn(), retryDraft: vi.fn(),
    describeDrafts: () => harness.localAttachments,
    stageAll: harness.stageAll, detachDrafts: harness.detachDrafts, clearDrafts: harness.clearDrafts,
  }) };
});
vi.mock('@/components/chat/composer/useChatScreenshotCapture', () => ({
  useChatScreenshotCapture: () => ({ captureScreenshot: vi.fn(), capturing: false }),
}));
vi.mock('@/components/chat/composer/useChatVoiceRecorder', () => ({
  useChatVoiceRecorder: () => ({
    recording: false, recordingSeconds: 0, startRecording: vi.fn(), stopRecording: vi.fn(),
  }),
}));
vi.mock('@/kernel/frontendRuntimeProfiler', async importOriginal => ({
  ...await importOriginal<typeof import('@/kernel/frontendRuntimeProfiler')>(),
  markTextInputIntent: () => null, markTextInputVisible: vi.fn(), scheduleAfterPaint: vi.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  // A negative control can fail before consuming a planned deferred call.
  void promise.catch(() => {});
  return { promise, resolve, reject };
}

function message(ulid: string, content: string): ChatMessage {
  return {
    id: ulid, ulid, content, conversationKind: 'friend', conversationId: 'A', senderPtid: 'self',
    type: 1, recalled: false, encrypted: false, readByPtids: [], deliveryState: 'sent',
    eventSequence: 0, sentAtMs: 1, attachments: [],
  };
}

let host: HTMLDivElement;
let root: Root;
let unmounted: boolean;

beforeEach(() => {
  vi.clearAllMocks();
  harness.state.activeTab = 'friend';
  harness.state.activeSessionUlid = 'A';
  harness.state.activeGroupUlid = 'A';
  harness.state.messages = {
    A: [message('a1', 'Original A'), message('a2', 'Second A')],
    B: [message('b1', 'Original B')],
  };
  harness.localAttachments = [];
  harness.realAttachments = false;
  harness.stageAll.mockReset();
  harness.sendFriendMessage.mockReset();
  harness.sendGroupMessage.mockReset();
  harness.editFriendMessage.mockReset();
  harness.editGroupMessage.mockReset();
  harness.state.addOptimisticOutbound.mockReset();
  harness.stageAttachmentSource.mockReset();
  harness.stageAll.mockResolvedValue([]);
  harness.sendFriendMessage.mockResolvedValue({ messageId: 'sent' });
  harness.sendGroupMessage.mockResolvedValue({ messageId: 'sent' });
  harness.editFriendMessage.mockResolvedValue(undefined);
  harness.editGroupMessage.mockResolvedValue(undefined);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {},
  }));
  vi.stubGlobal('ResizeObserver', class {
    observe() {} unobserve() {} disconnect() {}
  });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:client-01-owned'; }
    static revokeObjectURL(url: string) { harness.revokeObjectURL(url); }
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  unmounted = false;
});

afterEach(async () => {
  if (!unmounted) await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(<UIProvider><ChatMessageArea directOpenIntent={null} /></UIProvider>));
}

function input() {
  const element = host.querySelector<HTMLTextAreaElement>('[data-pt-text-input="chat-composer"]');
  expect(element).not.toBeNull();
  return element!;
}

async function type(value: string) {
  const element = input();
  expect(element.disabled).toBe(false);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(input().value).toBe(value);
}

async function click(selector: string) {
  const button = host.querySelector<HTMLButtonElement>(selector);
  expect(button).not.toBeNull();
  await act(async () => button!.click());
}

async function send() {
  await act(async () => input().dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter', bubbles: true, cancelable: true,
  })));
}

async function select(id: string, kind: 'friend' | 'group' = 'friend') {
  harness.state.activeTab = kind;
  if (kind === 'friend') harness.state.activeSessionUlid = id;
  else harness.state.activeGroupUlid = id;
  await render();
}

async function seed() {
  await render();
  await type('Draft A');
  await select('B');
  await type('Draft B');
  await select('A');
  expect(input().value).toBe('Draft A');
}

function banner() { return host.querySelector('.sc-composer__banner')?.textContent ?? ''; }
function error() { return host.querySelector('[data-chat-composer-error]')?.textContent ?? ''; }

describe('mounted composer draft and completion lifetime', () => {
  it('preserves a same-generation draft changed through the live emoji control while A is pending', async () => {
    await seed();
    const pending = deferred<{ messageId: string }>();
    harness.sendFriendMessage.mockReturnValueOnce(pending.promise);
    await send();
    await click('[data-action-id="composer-emoji"]');
    const emoji = document.querySelector<HTMLButtonElement>('.sc-emoji-panel__item');
    expect(emoji).not.toBeNull();
    await act(async () => emoji!.click());
    const changed = input().value;
    expect(changed).not.toBe('Draft A');
    await act(async () => pending.resolve({ messageId: 'sent-A' }));
    expect(input().value).toBe(changed);
    await select('B');
    await select('A');
    expect(input().value).toBe(changed);
  });

  it('clears only the unchanged origin draft after A succeeds while B is visible', async () => {
    await seed();
    const pending = deferred<{ messageId: string }>();
    harness.sendFriendMessage.mockReturnValueOnce(pending.promise);
    await send();
    expect(input().disabled).toBe(true);
    await select('B');
    const b = input();
    expect(b.disabled).toBe(false);
    expect(b.value).toBe('Draft B');
    await act(async () => pending.resolve({ messageId: 'sent-A' }));
    expect(input()).toBe(b);
    expect(input().value).toBe('Draft B');
    await select('A');
    expect(input().value).toBe('');
    await select('B');
    expect(input().value).toBe('Draft B');
    expect(harness.sendFriendMessage.mock.calls[0].slice(0, 3)).toEqual(['A', 'peer-A', 'Draft A']);
  });

  it('fences old A success across A -> B -> A without unlocking the newer A send', async () => {
    await seed();
    const oldSend = deferred<{ messageId: string }>();
    const newSend = deferred<{ messageId: string }>();
    harness.sendFriendMessage.mockReturnValueOnce(oldSend.promise).mockReturnValueOnce(newSend.promise);
    await send();
    await select('B');
    await select('A');
    await type('New A');
    await click('[data-testid="reply-a2"]');
    await send();
    const newer = input();
    await act(async () => oldSend.resolve({ messageId: 'old-A' }));
    expect(input()).toBe(newer);
    expect(input().value).toBe('New A');
    expect(input().disabled).toBe(true);
    expect(banner()).toContain('Second A');
    await act(async () => newSend.reject(new Error('new A failure')));
    expect(input().disabled).toBe(false);
    expect(error()).toContain('new A failure');
    await select('B');
    expect(input().value).toBe('Draft B');
    await select('A');
    expect(input().value).toBe('New A');
  });

  it('does not inject an old A failure into B or overwrite B error and reply', async () => {
    await seed();
    const oldSend = deferred<{ messageId: string }>();
    const newSend = deferred<{ messageId: string }>();
    harness.sendFriendMessage.mockReturnValueOnce(oldSend.promise).mockReturnValueOnce(newSend.promise);
    await send();
    await select('B');
    await click('[data-testid="reply-b1"]');
    await send();
    await act(async () => newSend.reject(new Error('B failure')));
    await act(async () => oldSend.reject(new Error('A failure')));
    expect(error()).toContain('B failure');
    expect(error()).not.toContain('A failure');
    expect(host.textContent).toContain('Original B');
    expect(input().value).toBe('Draft B');
    await select('A');
    expect(input().value).toBe('Draft A');
  });

  it('does not unlock B or clear its reply when old A succeeds', async () => {
    await seed();
    const oldSend = deferred<{ messageId: string }>();
    const bSend = deferred<{ messageId: string }>();
    harness.sendFriendMessage.mockReturnValueOnce(oldSend.promise).mockReturnValueOnce(bSend.promise);
    await send();
    await select('B');
    await click('[data-testid="reply-b1"]');
    await send();
    await act(async () => oldSend.resolve({ messageId: 'old-A' }));
    expect(input().disabled).toBe(true);
    expect(banner()).toContain('Original B');
    expect(input().value).toBe('Draft B');
    await act(async () => bSend.resolve({ messageId: 'sent-B' }));
    expect(input().value).toBe('');
    expect(banner()).toBe('');
  });

  it('restores the ordinary draft after editing is cancelled', async () => {
    await seed();
    await click('[data-testid="edit-a1"]');
    expect(input().value).toBe('Original A');
    await type('Changed edit A');
    await click('[data-action-id="composer-cancel-banner"]');
    expect(input().value).toBe('Draft A');
    await select('B');
    await select('A');
    expect(input().value).toBe('Draft A');
  });

  it('restores the ordinary draft after a successful deferred edit', async () => {
    await seed();
    const edit = deferred<void>();
    harness.editFriendMessage.mockReturnValueOnce(edit.promise);
    await click('[data-testid="edit-a1"]');
    await type('Changed edit A');
    await send();
    await act(async () => edit.resolve(undefined));
    expect(input().value).toBe('Draft A');
    expect(banner()).toBe('');
    expect(harness.editFriendMessage).toHaveBeenCalledWith('A', 'a1', 'Changed edit A');
    await select('B');
    await select('A');
    expect(input().value).toBe('Draft A');
  });

  it('retains failed edit text and restores the ordinary draft on cancel', async () => {
    await seed();
    const edit = deferred<void>();
    harness.editFriendMessage.mockReturnValueOnce(edit.promise);
    await click('[data-testid="edit-a1"]');
    await type('Failed edit A');
    await send();
    await act(async () => edit.reject(new Error('edit failed')));
    expect(input().value).toBe('Failed edit A');
    expect(input().disabled).toBe(false);
    expect(banner()).toContain('chat.social.composer.editing');
    expect(harness.notifyError).toHaveBeenCalledOnce();
    await click('[data-action-id="composer-cancel-banner"]');
    expect(input().value).toBe('Draft A');
  });

  it.each(['resolve', 'reject'] as const)('fences a %s edit completion after cancel and a new send', async outcome => {
    await seed();
    const edit = deferred<void>();
    const newer = deferred<{ messageId: string }>();
    harness.editFriendMessage.mockReturnValueOnce(edit.promise);
    harness.sendFriendMessage.mockReturnValueOnce(newer.promise);
    await click('[data-testid="edit-a1"]');
    await type('Pending edit A');
    await send();
    await click('[data-action-id="composer-cancel-banner"]');
    expect(input().value).toBe('Draft A');
    await type('New ordinary A');
    await click('[data-testid="reply-a2"]');
    await send();
    const ordinary = input();
    await act(async () => {
      if (outcome === 'resolve') edit.resolve(undefined);
      else edit.reject(new Error('old edit failed'));
    });
    expect(input()).toBe(ordinary);
    expect(input().value).toBe('New ordinary A');
    expect(input().disabled).toBe(true);
    expect(banner()).toContain('Second A');
    expect(harness.notifyError).not.toHaveBeenCalled();
    await act(async () => newer.reject(new Error('new failure')));
    expect(error()).toContain('new failure');
    expect(input().value).toBe('New ordinary A');
  });

  it('retires the edit session when selecting another conversation', async () => {
    await seed();
    await click('[data-testid="edit-a1"]');
    await type('Edit A');
    await select('B');
    expect(input().value).toBe('Draft B');
    expect(banner()).toBe('');
    await select('A');
    expect(input().value).toBe('Draft A');
    expect(banner()).toBe('');
  });

  it('does not let a friend completion mutate the group composer with the same ID', async () => {
    await render();
    await type('Friend draft');
    const pending = deferred<{ messageId: string }>();
    harness.sendFriendMessage.mockReturnValueOnce(pending.promise);
    await send();
    await select('A', 'group');
    await type('Group draft');
    await act(async () => pending.resolve({ messageId: 'friend' }));
    expect(input().value).toBe('Group draft');
    await send();
    expect(harness.sendGroupMessage.mock.calls[0].slice(0, 2)).toEqual(['A', 'Group draft']);
    expect(input().value).toBe('');
  });

  it('fences a cancelled reply send without clearing the newer same-mount draft', async () => {
    await seed();
    const pending = deferred<{ messageId: string }>();
    harness.sendFriendMessage.mockReturnValueOnce(pending.promise);
    await click('[data-testid="reply-a1"]');
    await send();
    await click('[data-action-id="composer-cancel-banner"]');
    await type('Draft after cancel');
    await act(async () => pending.resolve({ messageId: 'old-reply' }));
    expect(input().value).toBe('Draft after cancel');
    expect(input().disabled).toBe(false);
    await select('B');
    await select('A');
    expect(input().value).toBe('Draft after cancel');
  });

  it('continues optimistic attachment work against its origin while B remains untouched', async () => {
    await seed();
    const staged = deferred<never[]>();
    harness.localAttachments = [{
      localId: 'draft-image', filename: 'image.png', mimeType: 'image/png', size: 1,
      previewUrl: null, ownsPreviewUrl: false, isImage: true,
    }];
    harness.stageAll.mockReturnValueOnce(staged.promise);
    await render();
    await send();
    expect(input().value).toBe('');
    expect(harness.detachDrafts).toHaveBeenCalledOnce();
    await select('B');
    await type('Untouched B');
    await act(async () => staged.resolve([]));
    expect(harness.sendFriendMessage.mock.calls[0].slice(0, 3)).toEqual(['A', 'peer-A', 'Draft A']);
    expect(harness.state.patchOptimisticOutbound).toHaveBeenCalledWith(expect.any(String),
      expect.objectContaining({ status: 'sent' }));
    expect(input().value).toBe('Untouched B');
    expect(error()).toBe('');
  });

  it('suppresses late edit error feedback after the parent unmounts', async () => {
    await seed();
    const pending = deferred<void>();
    harness.editFriendMessage.mockReturnValueOnce(pending.promise);
    await click('[data-testid="edit-a1"]');
    await send();
    await act(async () => root.unmount());
    unmounted = true;
    await act(async () => pending.reject(new Error('late edit')));
    expect(harness.notifyError).not.toHaveBeenCalled();
  });

  it('transfers real attachment previews before B unmounts A, even when text cleanup is stale', async () => {
    harness.realAttachments = true;
    const staged = deferred<string>();
    harness.stageAttachmentSource.mockReturnValue(staged.promise);
    await seed();
    const file = new File(['image'], 'image.png', { type: 'image/png' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new Uint8Array([1, 2, 3]).buffer });
    await act(async () => {
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: {
        items: [{ type: 'image/png', getAsFile: () => file }],
      } });
      input().dispatchEvent(event);
    });
    expect(host.querySelector('[data-chat-attachment-drafts]')).not.toBeNull();
    harness.state.addOptimisticOutbound.mockImplementationOnce(() => {
      harness.state.activeSessionUlid = 'B';
      flushSync(() => root.render(<UIProvider><ChatMessageArea directOpenIntent={null} /></UIProvider>));
    });
    await send();
    expect(input().value).toBe('Draft B');
    expect(harness.revokeObjectURL).not.toHaveBeenCalledWith('blob:client-01-owned');
    await act(async () => staged.resolve('/staged/image.png'));
    expect(harness.sendFriendMessage).toHaveBeenCalledWith(
      'A', 'peer-A', 'Draft A', undefined, undefined,
      [expect.objectContaining({ filePath: '/staged/image.png', filename: 'image.png' })],
      undefined, expect.any(String),
    );
    expect(harness.revokeObjectURL).not.toHaveBeenCalledWith('blob:client-01-owned');
    expect(harness.discardAttachmentSource).not.toHaveBeenCalledWith('/staged/image.png');
    expect(input().value).toBe('Draft B');
  });

  it('keeps a failed direct-open visible with the error and a retry action', async () => {
    const previousSession = harness.state.activeSessionUlid;
    harness.state.activeSessionUlid = '';
    const onRetryDirect = vi.fn();
    const intent = {
      phase: 'failed' as const,
      peerPtid: 'ptid:otepad',
      federationId: 'peers',
      federationName: 'Peers',
      displayName: 'otepad',
      username: 'otepad',
      federatedHandle: '@otepad@station',
      homeStationDomain: 'station',
      homeStationPeerId: 'peer-station',
      error: {
        code: 'station_unreachable', title: 'title', message: 'station unreachable',
        severity: 'error' as const, recoverable: true,
      },
    };
    try {
      await act(async () => root.render(
        <UIProvider>
          <ChatMessageArea directOpenIntent={intent} onRetryDirect={onRetryDirect} />
        </UIProvider>,
      ));
      const failed = host.querySelector('[data-chat-direct-open-failed]');
      expect(failed).not.toBeNull();
      expect(failed?.textContent).toContain('station unreachable');
      const retry = host.querySelector<HTMLButtonElement>('[data-chat-direct-open-retry]');
      expect(retry).not.toBeNull();
      await act(async () => retry!.click());
      expect(onRetryDirect).toHaveBeenCalledOnce();
    } finally {
      harness.state.activeSessionUlid = previousSession;
    }
  });
});
