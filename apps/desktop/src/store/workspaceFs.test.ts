import { File as NodeFile } from 'node:buffer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentAttachmentRefInput, AgentWorkspaceFile } from '../services/desktop_api';
import type { ToolCallInfo } from './chat';
import type { ToolProjectionState } from '../runtimes/toolRuntime';

const state = vi.hoisted(() => ({
  epoch: 1, key: 'topic-1', refs: [] as AgentAttachmentRefInput[],
  tools: [] as ToolCallInfo[],
  projections: {} as ToolProjectionState,
  reconcileMessages: vi.fn(),
  api: {
    agentWorkspaceFsList: vi.fn(), agentWorkspaceFsRead: vi.fn(), agentWorkspaceGitDiff: vi.fn(),
    agentWorkspaceGitChanges: vi.fn(), ossUploadAgentAttachmentBytes: vi.fn(), ossDeleteAgentAttachment: vi.fn(),
    accountGetDeviceId: vi.fn(),
  },
}));
vi.mock('../services/desktop_api', () => ({ api: state.api }));
vi.mock('./session', () => ({ useSessionStore: { getState: () => ({ sessionEpoch: state.epoch }) } }));
vi.mock('./chat', () => ({
  useChatStore: { getState: () => ({
    currentSessionKey: state.key, composerAttachments: { [state.key]: state.refs },
    messages: [{ turnId: 'turn-1', toolCalls: state.tools }],
    setComposerAttachments: (_key: string, refs: AgentAttachmentRefInput[]) => { state.refs = refs; },
    requestComposerFocus: vi.fn(),
  }) },
}));
vi.mock('../runtimes/toolRuntime', async importOriginal => {
  const actual = await importOriginal<typeof import('../runtimes/toolRuntime')>();
  return {
    resolveToolCallProjection: actual.resolveToolCallProjection,
    toolRuntime: { getProjection: (id: string) => state.projections[id], reconcileMessages: state.reconcileMessages },
  };
});
import { useWorkspaceFsStore } from './workspaceFs';

const snapshot: AgentWorkspaceFile = {
  path: 'a.txt', content: 'first\nsecond\n', size: 13, truncated: false,
  root: '/granted', sha256: 'a'.repeat(64), side: 'worktree', revision: '',
};
const ref: AgentAttachmentRefInput = {
  attachment_id: 'att-1', object_ref: 'oss:one', mime_type: 'text/plain', filename: 'a.txt',
  size_bytes: 7, checksum: 'sha256:' + 'a'.repeat(64), authorization_scope: 'conversation:topic-1',
  expires_at: '', extracted_content_ref: '',
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('File', NodeFile);
  state.epoch = 1; state.key = 'topic-1'; state.refs = [];
  state.tools = [];
  state.projections = {};
  state.reconcileMessages.mockResolvedValue(false);
  state.api.accountGetDeviceId.mockResolvedValue({ device_id: 'this-device' });
  useWorkspaceFsStore.getState().reset();
  state.api.agentWorkspaceFsList.mockResolvedValue({ root: '/granted', rootName: 'granted', entries: [] });
  state.api.agentWorkspaceFsRead.mockResolvedValue(snapshot);
  state.api.ossUploadAgentAttachmentBytes.mockResolvedValue(ref);
  state.api.agentWorkspaceGitChanges.mockResolvedValue({ changes: [] });
  useWorkspaceFsStore.setState({ opened: {
    ...snapshot, diff: '', untracked: false, binary: false, baseRevision: '',
  } });
});

describe('tool locations use current workspace authority', () => {
  it.each(['local_file_write', 'local_file_edit', 'local_file_patch'])(
    'opens %s changes through the same current native root', async name => {
      state.tools = [{ id:'changed', name, status:'success', targetDeviceId:'this-device',
        result:JSON.stringify({ callId:'changed', toolName:name, output: name === 'local_file_patch'
          ? { files:[{ path:'/granted/a.txt', status:'applied' }] } : { path:'/granted/a.txt' } }) }];
      await useWorkspaceFsStore.getState().openToolLocation('changed','/granted/a.txt','file');
      expect(state.api.agentWorkspaceFsRead).toHaveBeenCalledWith('a.txt',{expectedRoot:'/granted'});
      expect(useWorkspaceFsStore.getState()).toMatchObject({ root:'/granted', loaded:true, opened:{path:'a.txt'} });
      await expect(useWorkspaceFsStore.getState().openToolLocation('changed','/granted/other.txt','file')).rejects.toThrow('locationUnavailable');
    });
  function readTool(path = '/granted/a.txt') {
    state.tools = [{ id: 'read', name: 'local_file_read', status: 'success', targetDeviceId: 'this-device',
      result: JSON.stringify({ path, content: 'original', bytesRead: 8, truncated: false }) }];
  }
  function restoredRead() {
    state.tools = [{ id: 'read', name: 'local_file_read', args: '{}', status: 'pending' }];
    state.projections = { read: {
      toolCallId: 'read', turnId: 'turn-1', toolName: 'local_file_read', arguments: '{}',
      status: 'success', pending: false, decisionRevision: 0, targetDeviceId: 'this-device',
      result: JSON.stringify({ path: '/granted/a.txt', content: 'old receipt bytes', bytesRead: 17, truncated: false }),
    } };
  }
  it('opens current native bytes after Provider-only history restores the original runtime receipt', async () => {
    restoredRead();
    await useWorkspaceFsStore.getState().openToolLocation('read', '/granted/a.txt', 'file');
    expect(state.api.agentWorkspaceFsRead).toHaveBeenCalledWith('a.txt', { expectedRoot: '/granted' });
    expect(useWorkspaceFsStore.getState().opened?.content).toBe(snapshot.content);
    expect(useWorkspaceFsStore.getState().opened?.content).not.toBe('old receipt bytes');
  });
  it('waits for the original device receipt when a completed file is clicked before diagnostics arrive', async () => {
    restoredRead();
    const projection = state.projections.read;
    state.projections = {};
    state.tools[0] = { ...state.tools[0], status: 'success', pending: false, result: projection.result };
    state.reconcileMessages.mockImplementationOnce(async () => {
      state.projections = { read: projection };
      return true;
    });
    await useWorkspaceFsStore.getState().openToolLocation('read', '/granted/a.txt', 'file');
    expect(state.reconcileMessages).toHaveBeenCalledOnce();
    expect(state.api.agentWorkspaceFsRead).toHaveBeenCalledWith('a.txt', { expectedRoot: '/granted' });
  });
  it('does not read native files after a Topic changes during device receipt hydration', async () => {
    restoredRead();
    state.projections = {};
    state.reconcileMessages.mockImplementationOnce(async () => { state.key = 'other-topic'; return false; });
    await expect(useWorkspaceFsStore.getState().openToolLocation('read', '/granted/a.txt', 'file'))
      .rejects.toThrow('workspaceChanged');
    expect(state.api.agentWorkspaceFsList).not.toHaveBeenCalled();
    expect(state.api.agentWorkspaceFsRead).not.toHaveBeenCalled();
  });
  it.each(['missing', 'call', 'turn', 'tool', 'device'] as const)(
    'rejects a %s restored projection before reading native files',
    async mismatch => {
      restoredRead();
      if (mismatch === 'missing') state.projections = {};
      else state.projections = { read: {
        ...state.projections.read,
        ...(mismatch === 'call' ? { toolCallId: 'foreign-call' } : {}),
        ...(mismatch === 'turn' ? { turnId: 'foreign-turn' } : {}),
        ...(mismatch === 'tool' ? { toolName: 'foreign-tool' } : {}),
        ...(mismatch === 'device' ? { targetDeviceId: 'foreign-device' } : {}),
      } };
      await expect(useWorkspaceFsStore.getState().openToolLocation('read', '/granted/a.txt', 'file')).rejects.toThrow();
      expect(state.api.agentWorkspaceFsRead).not.toHaveBeenCalled();
    },
  );
  it('opens a real result using the original root-bound reader', async () => {
    readTool();
    await useWorkspaceFsStore.getState().openToolLocation('read', '/granted/a.txt', 'file');
    expect(state.api.agentWorkspaceFsRead).toHaveBeenCalledWith('a.txt', { expectedRoot: '/granted' });
  });
  it('opens actual redacted receipts only through this native root and tool projection', async () => {
    const resource = 'wks-' + 'a'.repeat(64);
    state.api.agentWorkspaceFsList.mockResolvedValue({
      root: '/granted', rootName: 'granted', entries: [],
      toolPathRoots: { local_file_read: resource },
    });
    readTool(resource + '/a.txt');
    await useWorkspaceFsStore.getState().openToolLocation('read', resource + '/a.txt', 'file');
    expect(state.api.agentWorkspaceFsRead).toHaveBeenCalledWith('a.txt', { expectedRoot: '/granted' });
    const foreign = 'wks-' + 'b'.repeat(64) + '/a.txt';
    readTool(foreign);
    await expect(useWorkspaceFsStore.getState().openToolLocation('read', foreign, 'file')).rejects.toThrow('outsideRoot');
    expect(state.api.agentWorkspaceFsRead).toHaveBeenCalledTimes(1);
  });
  it.each(['local_file_write', 'local_file_edit', 'local_file_patch'])(
    'resolves %s opaque receipt paths through the native capability-specific root', async name => {
      const resource = 'wks-' + 'a'.repeat(64);
      const path = resource + '/a.txt';
      state.api.agentWorkspaceFsList.mockResolvedValue({
        root: '/granted', rootName: 'granted', entries: [], toolPathRoots: { [name]: resource },
      });
      state.tools = [{
        id: 'changed', name, status: 'success', targetDeviceId: 'this-device',
        result: JSON.stringify({ callId: 'changed', toolName: name, output: name === 'local_file_patch'
          ? { files: [{ path, status: 'applied' }] } : { path } }),
      }];
      await useWorkspaceFsStore.getState().openToolLocation('changed', path, 'file');
      expect(state.api.agentWorkspaceFsRead).toHaveBeenCalledWith('a.txt', { expectedRoot: '/granted' });
      state.api.agentWorkspaceFsList.mockResolvedValue({
        root: '/another-root', rootName: 'another', entries: [],
        toolPathRoots: { [name]: 'wks-' + 'b'.repeat(64) },
      });
      await expect(useWorkspaceFsStore.getState().openToolLocation('changed', path, 'file'))
        .rejects.toThrow('outsideRoot');
      expect(state.api.agentWorkspaceFsRead).toHaveBeenCalledTimes(1);
    },
  );
  it('rejects another device, an out-of-root result and a substituted location before file reading', async () => {
    readTool();
    state.tools[0].targetDeviceId = 'another-device';
    await expect(useWorkspaceFsStore.getState().openToolLocation('read', '/granted/a.txt', 'file')).rejects.toThrow('otherDevice');
    readTool('/other/a.txt');
    await expect(useWorkspaceFsStore.getState().openToolLocation('read', '/other/a.txt', 'file')).rejects.toThrow('outsideRoot');
    readTool();
    await expect(useWorkspaceFsStore.getState().openToolLocation('read', '/granted/secret.txt', 'file')).rejects.toThrow('locationUnavailable');
    expect(state.api.agentWorkspaceFsRead).not.toHaveBeenCalled();
  });
  it('cannot publish a late location read into another Topic', async () => {
    readTool();
    useWorkspaceFsStore.getState().closeFile();
    let release!: (value: AgentWorkspaceFile) => void;
    state.api.agentWorkspaceFsRead.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const opening = useWorkspaceFsStore.getState().openToolLocation('read', '/granted/a.txt', 'file');
    await vi.waitFor(() => expect(state.api.agentWorkspaceFsRead).toHaveBeenCalledOnce());
    state.key = 'other-topic';
    release(snapshot);
    await expect(opening).rejects.toThrow();
    expect(useWorkspaceFsStore.getState().opened).toBeNull();
  });
  it('does not pass an old opened file off as a newly successful read', async () => {
    readTool();
    state.api.agentWorkspaceFsRead.mockRejectedValueOnce(new Error('current read failed'));
    await expect(useWorkspaceFsStore.getState().openToolLocation('read', '/granted/a.txt', 'file'))
      .rejects.toThrow('current read failed');
  });
  it('opens every returned parent directory and returns from an old file to the directory tree', async () => {
    state.tools = [{ id: 'list', name: 'local_workspace_list', status: 'success', targetDeviceId: 'this-device',
      result: JSON.stringify({ path: '/granted', entries: [{ name: 'inner', path: '/granted/nested/inner', kind: 'directory', size: 0 }] }) }];
    await useWorkspaceFsStore.getState().openToolLocation('list', '/granted/nested/inner', 'directory');
    expect(state.api.agentWorkspaceFsList.mock.calls.map((call) => call[0])).toEqual(['', 'nested', 'nested/inner']);
    expect(useWorkspaceFsStore.getState().expanded).toEqual(['nested', 'nested/inner']);
    expect(useWorkspaceFsStore.getState().opened).toBeNull();
  });
});

describe('workspace source staging through the original composer', () => {
  it('uploads only selected original bytes and keeps source metadata in the original ref', async () => {
    await useWorkspaceFsStore.getState().stageSelection({ startLine: 2, endLine: 2 });
    expect(state.api.ossUploadAgentAttachmentBytes).toHaveBeenCalledWith({
      conversation_id: 'topic-1', filename: 'a.txt', mime_type: 'text/plain',
      bytes: Array.from(new TextEncoder().encode('second\n')),
    });
    expect(state.refs[0].source).toMatchObject({
      workspace_relative_path: 'a.txt', source_sha256: 'a'.repeat(64), start_line: 2, end_line: 2,
    });
    expect(useWorkspaceFsStore.getState().staged).toBe(true);
  });
  it('cannot upload a selection captured before account replacement', async () => {
    let release!: (value: AgentWorkspaceFile) => void;
    state.api.agentWorkspaceFsRead.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const staging = useWorkspaceFsStore.getState().stageSelection({ startLine: 1, endLine: 1 });
    await vi.waitFor(() => expect(state.api.agentWorkspaceFsRead).toHaveBeenCalledOnce());
    state.epoch++;
    release(snapshot);
    await staging;
    expect(state.api.ossUploadAgentAttachmentBytes).not.toHaveBeenCalled();
    expect(state.refs).toEqual([]);
  });
  it('late upload completion cannot append or delete through a replacement account', async () => {
    let release!: (value: AgentAttachmentRefInput) => void;
    state.api.ossUploadAgentAttachmentBytes.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const staging = useWorkspaceFsStore.getState().stageSelection({ startLine: 1, endLine: 1 });
    await vi.waitFor(() => expect(state.api.ossUploadAgentAttachmentBytes).toHaveBeenCalledOnce());
    state.epoch++; state.key = 'topic-2';
    useWorkspaceFsStore.getState().reset();
    release(ref);
    await staging;
    expect(state.refs).toEqual([]);
    expect(state.api.ossDeleteAgentAttachment).not.toHaveBeenCalled();
  });
  it('a reset fences an old same-account file open', async () => {
    let release!: (value: AgentWorkspaceFile) => void;
    state.api.agentWorkspaceFsRead.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const opening = useWorkspaceFsStore.getState().openFile('a.txt');
    useWorkspaceFsStore.getState().reset();
    release(snapshot);
    await opening;
    expect(useWorkspaceFsStore.getState().opened).toBeNull();
  });
  it('keeps a deleted file readable from its exact Git base', async () => {
    const revision = 'b'.repeat(40);
    useWorkspaceFsStore.setState({ isGit: true });
    state.api.agentWorkspaceFsRead.mockRejectedValueOnce(new Error('workspacePathNotFound'));
    state.api.agentWorkspaceFsRead.mockResolvedValueOnce({ ...snapshot, side: 'base', revision });
    state.api.agentWorkspaceGitDiff.mockResolvedValueOnce({
      path: 'a.txt', root: '/granted', baseRevision: revision, untracked: false,
      diff: '@@ -1,2 +0,0 @@\n-first\n-second\n',
    });
    await useWorkspaceFsStore.getState().openFile('a.txt');
    expect(state.api.agentWorkspaceFsRead).toHaveBeenLastCalledWith('a.txt', {
      expectedRoot: '/granted', side: 'base', revision,
    });
    expect(useWorkspaceFsStore.getState().opened).toMatchObject({
      content: snapshot.content, side: 'base', baseRevision: revision,
    });
  });
});
