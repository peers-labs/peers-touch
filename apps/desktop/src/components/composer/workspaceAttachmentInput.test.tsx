// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { URL as NodeURL } from 'node:url';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgentAttachmentDrafts } from './useAgentAttachmentDrafts';

const fixture = vi.hoisted(() => ({ epoch: 1, upload: vi.fn(), remove: vi.fn() }));
vi.mock('../../services/agentAttachments', () => ({
  uploadAgentAttachmentFile: fixture.upload, deleteAgentAttachment: fixture.remove,
}));
vi.mock('../../store/session', () => ({
  useSessionStore: Object.assign(
    (selector: (state: { sessionEpoch: number }) => unknown) => selector({ sessionEpoch: fixture.epoch }),
    { getState: () => ({ sessionEpoch: fixture.epoch }) },
  ),
}));
vi.mock('../../utils/logger', () => ({ log: { warn: vi.fn(), error: vi.fn() } }));

// Execute the actual ChatInput callback with the real attachment scope owner.
// Importing the entire page would replace unrelated runtime owners with mocks.
const source = ts.createSourceFile('ChatInput.tsx',
  readFileSync(new NodeURL('../ChatInput.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let callback: ts.ArrowFunction | undefined;
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'handlePickWorkspaceFile'
    && node.initializer && ts.isCallExpression(node.initializer) && ts.isArrowFunction(node.initializer.arguments[0])) {
    callback = node.initializer.arguments[0];
  }
  ts.forEachChild(node, visit);
}
visit(source);
if (!callback) throw new Error('Actual workspace attachment callback is missing');
const compiled = ts.transpileModule(`return (${callback.getText(source)});`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

let root: Root;
let host: HTMLDivElement;
let conversationId: string;
let drafts: ReturnType<typeof useAgentAttachmentDrafts>;
const focus = vi.fn();
const read = vi.fn();
const frames: FrameRequestCallback[] = [];

function Receiver({ topic }: { topic: string }) {
  drafts = useAgentAttachmentDrafts({ conversationId: topic, disabled: false, fallbackName: 'Attachment' });
  return null;
}
async function render(topic = 'topic-a') {
  conversationId = topic;
  await act(() => root.render(<Receiver topic={topic} />));
}
function pick() {
  return new Function('useChatStore', 'useSessionStore', 'getInputScope', 'readWorkspaceAttachment',
    'addFiles', 'requestAnimationFrame', 'textareaRef', compiled)(
    { getState: () => ({ currentSessionKey: conversationId }) },
    { getState: () => ({ sessionEpoch: fixture.epoch }) },
    drafts.getInputScope, read, drafts.addFiles,
    (frame: FrameRequestCallback) => frames.push(frame), { current: { focus } },
  ) as (path: string, root: string) => Promise<void>;
}

beforeEach(async () => {
  vi.clearAllMocks();
  fixture.epoch = 1;
  fixture.upload.mockImplementation(() => new Promise(() => undefined));
  fixture.remove.mockResolvedValue(undefined);
  frames.length = 0;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:workspace');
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

describe('workspace attachment input scope', () => {
  it.each(['switch-back', 'clear', 'account'])('rejects a deferred read after %s before staging or focus', async action => {
    let resolve!: (value: { file: File; source: undefined }) => void;
    read.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const work = pick()('/workspace/brief.md', '/workspace');
    const rejection = expect(work).rejects.toThrow('chat.input.workspaceChanged');
    if (action === 'switch-back') { await render('topic-b'); await render('topic-a'); }
    if (action === 'clear') await act(() => drafts.clearDrafts());
    if (action === 'account') fixture.epoch += 1;
    await act(async () => {
      resolve({ file: new File(['original bytes'], 'brief.md'), source: undefined });
      await rejection;
    });
    expect(fixture.upload).not.toHaveBeenCalled();
    expect(drafts.drafts).toHaveLength(0);
    expect(frames).toHaveLength(0);
    expect(focus).not.toHaveBeenCalled();
  });

  it('stages the exact current file but fences focus after a later reset', async () => {
    const file = new File(['original bytes'], 'brief.md', { type: 'text/plain' });
    read.mockResolvedValueOnce({ file, source: undefined });
    await act(() => pick()('/workspace/brief.md', '/workspace'));
    expect(fixture.upload.mock.calls[0][1]).toBe(file);
    expect(drafts.drafts[0].file).toBe(file);
    await act(() => drafts.clearDrafts());
    frames.forEach(frame => frame(0));
    expect(focus).not.toHaveBeenCalled();
  });

  it('focuses the current input after staging', async () => {
    read.mockResolvedValueOnce({ file: new File(['original'], 'brief.md'), source: undefined });
    await act(() => pick()('/workspace/brief.md', '/workspace'));
    frames.forEach(frame => frame(0));
    expect(focus).toHaveBeenCalledOnce();
  });
});
