// @vitest-environment jsdom
import { act, type ClipboardEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgentAttachmentDrafts } from './useAgentAttachmentDrafts';

const fixture = vi.hoisted(() => ({ epoch: 1, upload: vi.fn(), remove: vi.fn() }));
vi.mock('../../services/agentAttachments', () => ({
  uploadAgentAttachmentFile: fixture.upload,
  deleteAgentAttachment: fixture.remove,
}));
vi.mock('../../store/session', () => ({
  useSessionStore: Object.assign(
    (selector: (state: { sessionEpoch: number }) => unknown) => selector({ sessionEpoch: fixture.epoch }),
    { getState: () => ({ sessionEpoch: fixture.epoch }) },
  ),
}));
vi.mock('../../utils/logger', () => ({ log: { warn: vi.fn(), error: vi.fn() } }));

let root: Root;
let host: HTMLDivElement;
let drafts: ReturnType<typeof useAgentAttachmentDrafts>;
const read = vi.fn();
const error = vi.fn();

function Receiver({ conversationId }: { conversationId: string }) {
  drafts = useAgentAttachmentDrafts({
    conversationId, disabled: false, fallbackName: 'Attachment', onPasteError: error,
  });
  return null;
}

async function render(conversationId = 'topic-a') {
  await act(() => root.render(<Receiver conversationId={conversationId} />));
}

function paste({
  files = [], types = [], trusted = true,
}: { files?: File[]; types?: string[]; trusted?: boolean } = {}) {
  const preventDefault = vi.fn();
  const event = {
    clipboardData: { files, types, items: [] },
    nativeEvent: { isTrusted: trusted }, preventDefault,
  } as unknown as ClipboardEvent<HTMLTextAreaElement>;
  return { event, preventDefault };
}

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function bytes(file: File) {
  return new Promise<number[]>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(Array.from(new Uint8Array(reader.result as ArrayBuffer)));
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  fixture.epoch = 1;
  fixture.upload.mockImplementation(() => new Promise(() => undefined));
  fixture.remove.mockResolvedValue(undefined);
  read.mockResolvedValue([]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({}));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { read } });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:original-image');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await render();
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('original attachment paste owner', () => {
  it('keeps directly exposed files on the original upload path', async () => {
    const file = new File(['original file'], 'brief.md', { type: 'text/plain' });
    const input = paste({ files: [file], types: ['Files'] });
    await act(() => drafts.handlePaste(input.event));
    expect(input.preventDefault).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
    expect(fixture.upload.mock.calls[0][1]).toBe(file);
  });

  it.each([['text/plain'], ['text/html'], ['Files']])('preserves normal %s paste', async type => {
    const input = paste({ types: [type] });
    await act(() => drafts.handlePaste(input.event));
    expect(input.preventDefault).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(fixture.upload).not.toHaveBeenCalled();
  });

  it('never reads the system clipboard for an untrusted event', async () => {
    await act(() => drafts.handlePaste(paste({ trusted: false }).event));
    expect(read).not.toHaveBeenCalled();
  });

  it('reads in the original gesture and uploads all original PNG bytes', async () => {
    const original = [137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 128];
    const image = new Blob([new Uint8Array(original)], { type: 'image/png' });
    const result = pending<ClipboardItem[]>();
    read.mockReturnValueOnce(result.promise);
    await act(() => {
      drafts.handlePaste(paste().event);
      expect(read).toHaveBeenCalledOnce();
    });
    expect(drafts.uploading).toBe(true);
    await act(async () => result.resolve([
      { types: ['image/png'], getType: vi.fn().mockResolvedValue(image) } as unknown as ClipboardItem,
    ]));
    const file = fixture.upload.mock.calls[0][1] as File;
    expect(file.name).toBe('Attachment.png');
    expect(file.type).toBe('image/png');
    expect(await bytes(file)).toEqual(original);
    expect(drafts.drafts[0].file).toBe(file);
  });

  it.each(['switch-back', 'account', 'clear', 'unmount'])('retires an unfinished %s read', async action => {
    const result = pending<ClipboardItem[]>();
    read.mockReturnValueOnce(result.promise);
    await act(() => drafts.handlePaste(paste().event));
    if (action === 'switch-back') { await render('topic-b'); await render('topic-a'); }
    if (action === 'account') fixture.epoch += 1;
    if (action === 'clear') await act(() => drafts.clearDrafts());
    if (action === 'unmount') { await act(() => root.unmount()); root = createRoot(host); }
    await act(async () => result.resolve([
      { types: ['image/png'], getType: vi.fn().mockResolvedValue(new Blob(['original'])) } as unknown as ClipboardItem,
    ]));
    expect(fixture.upload).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('also retires a read while image bytes are being obtained', async () => {
    const image = pending<Blob>();
    read.mockResolvedValueOnce([
      { types: ['image/png'], getType: () => image.promise } as unknown as ClipboardItem,
    ]);
    await act(() => drafts.handlePaste(paste().event));
    await render('topic-b');
    await render('topic-a');
    await act(() => image.resolve(new Blob(['original'], { type: 'image/png' })));
    expect(fixture.upload).not.toHaveBeenCalled();
  });

  it('reports a current read failure and releases the send block', async () => {
    read.mockRejectedValueOnce(new Error('Permission denied'));
    await act(async () => { drafts.handlePaste(paste().event); });
    expect(error).toHaveBeenCalledExactlyOnceWith('chat.input.clipboardReadFailed');
    expect(drafts.uploading).toBe(false);
    expect(fixture.upload).not.toHaveBeenCalled();
  });

  it('does not report a retired failure in the next Topic', async () => {
    const result = pending<ClipboardItem[]>();
    read.mockReturnValueOnce(result.promise);
    await act(() => drafts.handlePaste(paste().event));
    await render('topic-b');
    await act(() => result.reject(new Error('Permission denied')));
    expect(error).not.toHaveBeenCalled();
    expect(drafts.uploading).toBe(false);
  });
});
