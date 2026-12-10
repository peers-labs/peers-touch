import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api } from '../services/desktop_api';
import { ArtifactStaleBaseError, useTaskArtifactStore } from './taskArtifacts';
import { webcrypto } from 'node:crypto';
import { createHash } from 'node:crypto';
import { File } from 'node:buffer';
import { uploadAgentAttachmentFile } from '../services/agentAttachments';
import { ArtifactFeedbackKind } from '../gen/proto/domain/agent/agent_pb';

const session = vi.hoisted(() => ({ sessionEpoch: 1 }));
const chat = vi.hoisted(() => ({
  composerAttachments: {} as Record<string, unknown[]>,
  setComposerAttachments: vi.fn(),
}));
vi.mock('./session', () => ({ useSessionStore: { getState: () => session } }));
vi.mock('./chat', () => ({ useChatStore: { getState: () => chat } }));
vi.mock('../services/agentAttachments', () => ({ uploadAgentAttachmentFile: vi.fn() }));

vi.mock('../storage/desktopAgentChatCache', () => ({
  getDesktopAgentChatCache: vi.fn(),
  createDesktopClientStorageRuntime: vi.fn(),
}));
vi.mock('../services/desktop_api', () => ({
  api: {
    listTaskArtifacts: vi.fn(),
    listTaskArtifactVersions: vi.fn(),
    getTaskArtifactVersionBody: vi.fn(),
    claimTaskArtifactVersion: vi.fn(),
    submitTaskArtifactFeedback: vi.fn(),
    recordTaskArtifactCheck: vi.fn(),
    acceptTaskArtifactVersion: vi.fn(),
    listTaskArtifactFeedback: vi.fn(),
    listTaskArtifactChecks: vi.fn(),
    listTaskArtifactAcceptances: vi.fn(),
    uploadAgentTurnArtifact: vi.fn(),
  },
}));

const conversationId = 'artifact-conversation';

function artifactResponse(overrides: Record<string, unknown> = {}) {
  return {
    artifact: {
      artifactId: 'art-1',
      taskId: 'task-1',
      conversationId,
      kind: 'LOGICAL_ARTIFACT_KIND_DOCUMENT',
      name: 'Site study',
      currentVersionId: 'ver-1',
      currentSeq: 1,
    },
    version: {
      versionId: 'ver-1',
      artifactId: 'art-1',
      seq: 1,
      origin: 'ARTIFACT_VERSION_ORIGIN_AGENT_OUTPUT',
      sha256: createHash('sha256').update('# Site study').digest('hex'),
      size: BigInt(Buffer.byteLength('# Site study')),
      sourceTurnId: 'turn-1',
      sourceMessageId: 'msg-1',
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('File', File);
  session.sessionEpoch = 1;
  chat.composerAttachments = {};
  useTaskArtifactStore.getState().reset();
  mockArtifactReadback();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mockArtifactReadback() {
  vi.mocked(api.listTaskArtifacts).mockResolvedValue({ artifacts: [] } as never);
  vi.mocked(api.listTaskArtifactVersions).mockResolvedValue({ versions: [] } as never);
  vi.mocked(api.listTaskArtifactFeedback).mockResolvedValue({ feedback: [] } as never);
  vi.mocked(api.listTaskArtifactChecks).mockResolvedValue({ checks: [] } as never);
  vi.mocked(api.listTaskArtifactAcceptances).mockResolvedValue({ acceptances: [] } as never);
}

const fileSource = {
  id: 'original-file', conversationId, turnId: 'turn-1', agentId: 'agent-1', toolCallId: 'write-tool',
  name: 'summary.md', size: 12, sha256: 'a'.repeat(64), beforeSha256: '', unifiedDiff: '', diffTruncated: false,
  clientLocalRef: 'local-file', clientDeviceId: 'device-1', stationObjectRef: 'cas/original-file',
  localAvailable: true, createdAt: 1,
};

function htmlVersionResponse(versionId: string, css: string) {
  const body = '<link rel="stylesheet" href="theme.css"><h1>Original</h1>';
  const resource = {
    path: 'theme.css', name: 'theme.css', mimeType: 'text/css', size: BigInt(Buffer.byteLength(css)),
    sha256: createHash('sha256').update(css).digest('hex'), stationObjectRef: `private/${versionId}/css`,
  };
  const sha256 = createHash('sha256').update(body).digest('hex');
  const identity = JSON.stringify({
    Entry: 'index.html', SHA: sha256,
    Resources: [{ Path: resource.path, MIME: resource.mimeType, SHA: resource.sha256, Size: Number(resource.size) }],
  });
  return {
    body, resources: [{ resource, body: new TextEncoder().encode(css) }],
    version: { ...artifactResponse().version, versionId, sha256, size: BigInt(Buffer.byteLength(body)),
      contentType: 'text/html', resourceBundle: { entryPath: 'index.html', resources: [resource],
        sha256: createHash('sha256').update(identity).digest('hex') } },
  };
}

it('retains v1 dependencies after a dependency-only v2 and clears both with the Session', async () => {
  const first = htmlVersionResponse('html-v1', 'h1{color:red}');
  const second = htmlVersionResponse('html-v2', 'h1{color:blue}');
  vi.mocked(api.getTaskArtifactVersionBody).mockResolvedValueOnce(first as never).mockResolvedValueOnce(second as never);
  await useTaskArtifactStore.getState().selectVersion('html-v1');
  await useTaskArtifactStore.getState().selectVersion('html-v2');
  const state = useTaskArtifactStore.getState();
  expect(state.bodyByVersion['html-v1']).toBe(state.bodyByVersion['html-v2']);
  expect(new TextDecoder().decode(state.resourcesByVersion['html-v1'][0].body)).toBe('h1{color:red}');
  expect(new TextDecoder().decode(state.resourcesByVersion['html-v2'][0].body)).toBe('h1{color:blue}');
  state.reset();
  expect(useTaskArtifactStore.getState().bodyByVersion).toEqual({});
  expect(useTaskArtifactStore.getState().resourcesByVersion).toEqual({});
});

it('refuses a changed dependency before publishing either entry or dependency cache', async () => {
  const response = htmlVersionResponse('html-v1', 'h1{color:red}');
  response.resources[0].body = new TextEncoder().encode('h1{color:tan}');
  vi.mocked(api.getTaskArtifactVersionBody).mockResolvedValue(response as never);
  await expect(useTaskArtifactStore.getState().selectVersion('html-v1')).rejects.toThrow('DEPENDENCY_INTEGRITY');
  expect(useTaskArtifactStore.getState().bodyByVersion).toEqual({});
  expect(useTaskArtifactStore.getState().resourcesByVersion).toEqual({});
});

it('reuses the exact original-file claim identity after a failed response', async () => {
  mockArtifactReadback();
  vi.mocked(api.claimTaskArtifactVersion).mockClear();
  vi.mocked(api.claimTaskArtifactVersion)
    .mockRejectedValueOnce(new Error('response lost'))
    .mockResolvedValueOnce(artifactResponse({ version: { ...artifactResponse().version, sourceTurnArtifactId: fileSource.id } }) as never);
  const store = useTaskArtifactStore.getState();
  await expect(store.claimFromFile({ source: fileSource })).rejects.toThrow('response lost');
  await store.claimFromFile({ source: fileSource });
  const first = vi.mocked(api.claimTaskArtifactVersion).mock.calls[0][0];
  const second = vi.mocked(api.claimTaskArtifactVersion).mock.calls[1][0];
  expect(first.clientIdempotencyKey).toBe(second.clientIdempotencyKey);
  expect(first.clientIdempotencyKey?.length).toBeLessThan(100);
  expect(first).toMatchObject({ conversationId, sourceTurnArtifactId: fileSource.id });
  expect(first.sourceMessageId).toBeUndefined();
  expect(first.body).toBeUndefined();
});

it('opens the version of the original file without another claim', async () => {
  mockArtifactReadback();
  const originalVersion = { ...artifactResponse().version, sourceTurnArtifactId: fileSource.id,
    sha256: createHash('sha256').update('original bytes').digest('hex'), size: 14n };
  vi.mocked(api.listTaskArtifacts).mockResolvedValue({ artifacts: [artifactResponse().artifact] } as never);
  vi.mocked(api.listTaskArtifactVersions).mockResolvedValue({ versions: [originalVersion] } as never);
  vi.mocked(api.getTaskArtifactVersionBody).mockResolvedValue({ version: originalVersion, body: 'original bytes' } as never);
  vi.mocked(api.claimTaskArtifactVersion).mockClear();
  const response = await useTaskArtifactStore.getState().claimFromFile({ source: fileSource });
  expect(response.version?.versionId).toBe(originalVersion.versionId);
  expect(api.claimTaskArtifactVersion).not.toHaveBeenCalled();
});

it('keeps pending feedback and the exact original base on a file revision conflict', async () => {
  mockArtifactReadback();
  const pending = { feedbackId: 'feedback-1', baseVersionId: 'ver-old', anchorText: 'original', kind: 'selection' as const };
  useTaskArtifactStore.setState({ pendingFeedbackByArtifact: { 'art-1': pending } });
  vi.mocked(api.listTaskArtifactFeedback).mockResolvedValue({
    feedback: [{ ...pending, artifactId: 'art-1', resultingVersionId: '', kind: ArtifactFeedbackKind.SELECTION }],
  } as never);
  vi.mocked(api.claimTaskArtifactVersion).mockClear();
  vi.mocked(api.claimTaskArtifactVersion).mockRejectedValueOnce(new Error('artifact base version is stale; current_version_id=ver-new'));
  await expect(useTaskArtifactStore.getState().claimFromFile({
    source: fileSource, artifactId: 'art-1', expectedBaseVersionId: 'ver-new',
  })).rejects.toThrow('current_version_id=ver-new');
  expect(api.claimTaskArtifactVersion).toHaveBeenCalledWith(expect.objectContaining({
    expectedBaseVersionId: 'ver-old', feedbackId: 'feedback-1', origin: 'ARTIFACT_VERSION_ORIGIN_FEEDBACK_REVISION',
  }));
  expect(useTaskArtifactStore.getState().pendingFeedbackByArtifact['art-1']).toEqual(pending);
});

it('does not publish or open an old-account file claim after the session changes', async () => {
  mockArtifactReadback();
  let settle!: (response: never) => void;
  vi.mocked(api.claimTaskArtifactVersion).mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }));
  const pending = useTaskArtifactStore.getState().claimFromFile({ source: fileSource });
  await vi.waitFor(() => expect(settle).toBeTypeOf('function'));
  session.sessionEpoch += 1;
  useTaskArtifactStore.getState().reset();
  settle(artifactResponse() as never);
  await expect(pending).rejects.toThrow('retired session');
  expect(useTaskArtifactStore.getState().artifactsByConversation).toEqual({});
  expect(useTaskArtifactStore.getState().openArtifactId).toBeNull();
});

it('recovers unresolved feedback with the exact original base after restart', async () => {
  vi.mocked(api.listTaskArtifactFeedback).mockResolvedValue({
    feedback: [
      { feedbackId: 'done', resultingVersionId: 'ver-2', baseVersionId: 'ver-1' },
      { feedbackId: 'pending', resultingVersionId: '', baseVersionId: 'ver-old', anchorText: '原文', kind: ArtifactFeedbackKind.COMMENT },
    ],
  } as never);
  await useTaskArtifactStore.getState().loadDetail('art-1');
  expect(useTaskArtifactStore.getState().pendingFeedbackByArtifact['art-1']).toEqual({
    feedbackId: 'pending', baseVersionId: 'ver-old', anchorText: '原文', kind: 'comment',
  });
});

it('ignores a superseded detail read instead of erasing newer feedback', async () => {
  let settle!: (response: never) => void;
  vi.mocked(api.listTaskArtifactFeedback)
    .mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }))
    .mockResolvedValueOnce({ feedback: [{
      feedbackId: 'pending-new', baseVersionId: 'ver-1', anchorText: 'new', kind: ArtifactFeedbackKind.SELECTION,
    }] } as never);
  const store = useTaskArtifactStore.getState();
  const old = store.loadDetail('art-1');
  vi.mocked(api.submitTaskArtifactFeedback).mockResolvedValue({
    feedback: { feedbackId: 'pending-new' },
  } as never);
  await store.quoteSelectionToComposer({
    conversationId, artifactId: 'art-1', baseVersionId: 'ver-1', anchorText: 'new',
    kind: 'selection', composerSeed: vi.fn(),
  });
  await store.loadDetail('art-1');
  settle({ feedback: [] } as never);
  await old;
  expect(useTaskArtifactStore.getState().pendingFeedbackByArtifact['art-1']?.feedbackId).toBe('pending-new');
});

it('does not continue a file claim after a late original Topic read', async () => {
  let settle!: (response: never) => void;
  vi.mocked(api.listTaskArtifacts).mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }));
  const pending = useTaskArtifactStore.getState().claimFromFile({ source: fileSource });
  session.sessionEpoch += 1;
  useTaskArtifactStore.getState().reset();
  settle({ artifacts: [] } as never);
  await expect(pending).rejects.toThrow('retired session');
  expect(api.claimTaskArtifactVersion).not.toHaveBeenCalled();
  expect(api.uploadAgentTurnArtifact).not.toHaveBeenCalled();
});

async function mockSelectedVersion(body: string) {
  const bytes = new TextEncoder().encode(body);
  const digest = await webcrypto.subtle.digest('SHA-256', bytes);
  const sha256 = Buffer.from(digest).toString('hex');
  const version = { ...artifactResponse().version, size: BigInt(bytes.length), sha256 };
  vi.mocked(api.getTaskArtifactVersionBody).mockResolvedValue({ version, body } as never);
  return version;
}

it('attaches exact selected-version UTF-8 bytes to the explicitly chosen Topic', async () => {
  const body = '# 原始版本\n保留换行。\n';
  const version = await mockSelectedVersion(body);
  const attachment = { id: 'uploaded-version', objectRef: 'oss/selected-version' };
  vi.mocked(uploadAgentAttachmentFile).mockResolvedValue(attachment as never);
  chat.composerAttachments['target-topic'] = [{ id: 'existing' }];
  await useTaskArtifactStore.getState().attachVersionToTopic('ver-1', 'target-topic');
  const [scope, file, source] = vi.mocked(uploadAgentAttachmentFile).mock.calls[0];
  expect(scope.conversationId).toBe('target-topic');
  expect(scope.assertCurrent).toBeTypeOf('function');
  expect(file.type).toBe('text/plain');
  expect(file.name).toBe('art-1-v1-ver-1.txt');
  expect(await file.text()).toBe(body);
  expect(source).toMatchObject({
    logical_artifact_version_id: 'ver-1',
    source_sha256: version.sha256,
    side: 'AGENT_ATTACHMENT_SOURCE_SIDE_UNSPECIFIED', workspace_relative_path: '',
    start_line: 0, end_line: 0,
  });
  expect(chat.setComposerAttachments).toHaveBeenCalledWith('target-topic', [{ id: 'existing' }, attachment]);
  expect(chat.setComposerAttachments).not.toHaveBeenCalledWith(conversationId, expect.anything());
});

it('uses the original logical document name when staging an immutable version', async () => {
  const body = '{"消息":"保留原始 JSON"}\n';
  await mockSelectedVersion(body);
  useTaskArtifactStore.setState({
    artifactsByConversation: {
      [conversationId]: [{ ...artifactResponse().artifact, name: '分析-report.json' }] as never,
    },
  });
  await useTaskArtifactStore.getState().attachVersionToTopic('ver-1', 'target-topic');
  const [, file] = vi.mocked(uploadAgentAttachmentFile).mock.calls[0];
  expect(file.name).toBe('分析-report.json-v1-ver-1.txt');
  expect(await file.text()).toBe(body);
});

it('rejects substituted version bytes before attachment upload', async () => {
  await mockSelectedVersion('# original');
  vi.mocked(api.getTaskArtifactVersionBody).mockResolvedValue({
    version: { ...artifactResponse().version, size: 10n, sha256: '0'.repeat(64) }, body: '# changed',
  } as never);
  await expect(useTaskArtifactStore.getState().attachVersionToTopic('ver-1', 'target-topic'))
    .rejects.toThrow('original hash');
  expect(uploadAgentAttachmentFile).not.toHaveBeenCalled();
});

it('does not place a late upload in another account composer', async () => {
  await mockSelectedVersion('# original');
  let settle!: (response: never) => void;
  vi.mocked(uploadAgentAttachmentFile).mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }));
  const pending = useTaskArtifactStore.getState().attachVersionToTopic('ver-1', 'target-topic');
  await vi.waitFor(() => expect(settle).toBeTypeOf('function'));
  session.sessionEpoch += 1;
  useTaskArtifactStore.getState().reset();
  settle({ id: 'old-private-upload' } as never);
  await expect(pending).rejects.toThrow('retired session');
  expect(chat.setComposerAttachments).not.toHaveBeenCalled();
});

it('does not republish old detail or body responses after reset', async () => {
  mockArtifactReadback();
  let settleVersions!: (response: never) => void;
  vi.mocked(api.listTaskArtifactVersions).mockImplementationOnce(() => new Promise((resolve) => { settleVersions = resolve; }));
  const detail = useTaskArtifactStore.getState().loadDetail('art-1');
  useTaskArtifactStore.getState().reset();
  settleVersions({ versions: [artifactResponse().version] } as never);
  await expect(detail).rejects.toThrow('retired session');
  expect(useTaskArtifactStore.getState().versionsByArtifact).toEqual({});
  let settleBody!: (response: never) => void;
  vi.mocked(api.getTaskArtifactVersionBody).mockImplementationOnce(() => new Promise((resolve) => { settleBody = resolve; }));
  const body = useTaskArtifactStore.getState().selectVersion('ver-1');
  useTaskArtifactStore.getState().reset();
  settleBody({ body: 'private old bytes' } as never);
  await expect(body).rejects.toThrow('retired session');
  expect(useTaskArtifactStore.getState().bodyByVersion).toEqual({});
});

it('claims an assistant message into an artifact and loads versions and body', async () => {
  vi.mocked(api.listTaskArtifacts).mockResolvedValue({
    artifacts: [artifactResponse().artifact as never],
  } as never);
  vi.mocked(api.listTaskArtifactVersions).mockResolvedValue({
    versions: [artifactResponse().version],
  } as never);
  vi.mocked(api.getTaskArtifactVersionBody).mockResolvedValue({
    version: artifactResponse().version,
    body: '# Site study',
  } as never);
  vi.mocked(api.listTaskArtifactFeedback).mockResolvedValue({ feedback: [] } as never);
  vi.mocked(api.listTaskArtifactChecks).mockResolvedValue({ checks: [] } as never);
  vi.mocked(api.listTaskArtifactAcceptances).mockResolvedValue({ acceptances: [] } as never);
  vi.mocked(api.claimTaskArtifactVersion).mockResolvedValue(artifactResponse() as never);

  const store = useTaskArtifactStore.getState();
  const response = await store.claimFromMessage({
    conversationId,
    turnId: 'turn-1',
    messageId: 'msg-1',
    adoptedAttachmentRefs: ['oss/material/tw-d3.png'],
  });
  expect(response.artifact?.artifactId).toBe('art-1');

  await store.openPanel(conversationId, 'art-1');
  expect(useTaskArtifactStore.getState().selectedVersionId).toBe('ver-1');
  expect(useTaskArtifactStore.getState().bodyByVersion['ver-1']).toBe('# Site study');

  const claimed = await store.claimedMessageIds(conversationId);
  expect(claimed.has('msg-1')).toBe(true);
  expect(api.claimTaskArtifactVersion).toHaveBeenCalledWith(expect.objectContaining({
    conversationId,
    sourceMessageId: 'msg-1',
    origin: 'ARTIFACT_VERSION_ORIGIN_AGENT_OUTPUT',
    adoptedAttachmentRefs: ['oss/material/tw-d3.png'],
  }));
});

it('coalesces concurrent detail and body requests for the same target', async () => {
  vi.mocked(api.listTaskArtifacts).mockResolvedValue({ artifacts: [] } as never);
  vi.mocked(api.listTaskArtifactVersions).mockResolvedValue({
    versions: [artifactResponse().version],
  } as never);
  vi.mocked(api.listTaskArtifactFeedback).mockResolvedValue({ feedback: [] } as never);
  vi.mocked(api.listTaskArtifactChecks).mockResolvedValue({ checks: [] } as never);
  vi.mocked(api.listTaskArtifactAcceptances).mockResolvedValue({ acceptances: [] } as never);
  vi.mocked(api.getTaskArtifactVersionBody).mockResolvedValue({
    version: artifactResponse().version,
    body: '# Site study',
  } as never);

  const store = useTaskArtifactStore.getState();
  vi.mocked(api.listTaskArtifactVersions).mockClear();
  const firstDetail = store.loadDetail('art-1');
  const joinedDetail = store.loadDetail('art-1');
  expect(api.listTaskArtifactVersions).toHaveBeenCalledTimes(1);
  await Promise.all([firstDetail, joinedDetail]);

  let resolvePendingBody: (value: unknown) => void = () => undefined;
  vi.mocked(api.getTaskArtifactVersionBody).mockImplementation(
    ((versionId: string) => {
      if (versionId === 'ver-pending') {
        return new Promise((resolve) => {
          resolvePendingBody = resolve;
        });
      }
      return Promise.resolve({
        version: { ...artifactResponse().version, versionId,
          sha256: createHash('sha256').update(`body-${versionId}`).digest('hex'),
          size: BigInt(Buffer.byteLength(`body-${versionId}`)) },
        body: `body-${versionId}`,
      });
    }) as never,
  );

  vi.mocked(api.getTaskArtifactVersionBody).mockClear();
  const firstBody = store.selectVersion('ver-pending');
  const joinedBody = store.selectVersion('ver-pending');
  expect(api.getTaskArtifactVersionBody).toHaveBeenCalledTimes(1);
  expect(api.getTaskArtifactVersionBody).toHaveBeenCalledWith('ver-pending');
  resolvePendingBody({
    version: { ...artifactResponse().version, versionId: 'ver-pending',
      sha256: createHash('sha256').update('pending body').digest('hex'), size: 12n },
    body: 'pending body',
  });
  await Promise.all([firstBody, joinedBody]);
  expect(useTaskArtifactStore.getState().bodyByVersion['ver-pending']).toBe('pending body');
});

it('records structural/human checks and accepts only the current version', async () => {
  vi.mocked(api.listTaskArtifacts).mockResolvedValue({ artifacts: [] } as never);
  vi.mocked(api.listTaskArtifactVersions).mockResolvedValue({ versions: [] } as never);
  vi.mocked(api.listTaskArtifactFeedback).mockResolvedValue({ feedback: [] } as never);
  vi.mocked(api.listTaskArtifactChecks).mockResolvedValue({ checks: [] } as never);
  vi.mocked(api.listTaskArtifactAcceptances).mockResolvedValue({ acceptances: [] } as never);
  vi.mocked(api.recordTaskArtifactCheck)
    .mockResolvedValueOnce({
      check: { checkId: 'chk-struct', result: 1, checkType: 1 },
    } as never)
    .mockResolvedValueOnce({
      check: { checkId: 'chk-human', result: 1, checkType: 2 },
    } as never);
  vi.mocked(api.acceptTaskArtifactVersion).mockResolvedValue({
    acceptance: { acceptanceId: 'acc-1', artifactId: 'art-1', versionId: 'ver-1', current: true },
  } as never);

  const store = useTaskArtifactStore.getState();
  const structural = await store.recordStructuralCheck('art-1', 'ver-1', '# body\nline');
  expect(structural.checkId).toBe('chk-struct');
  expect(api.recordTaskArtifactCheck).toHaveBeenNthCalledWith(1, expect.objectContaining({
    checkType: 'ARTIFACT_CHECK_TYPE_STRUCTURAL',
    result: 'ARTIFACT_CHECK_RESULT_PASSED',
  }));

  const human = await store.recordHumanReview('art-1', 'ver-1', true);
  expect(human.checkId).toBe('chk-human');

  const accepted = await store.acceptCurrent('art-1', 'ver-1');
  expect(accepted.acceptance?.current).toBe(true);
});

it('re-reads current version and throws ArtifactStaleBaseError on a 409 human edit', async () => {
  // The editor loaded ver-1; another revision advanced current to ver-2.
  const conflict = Object.assign(
    new Error('artifact base version is stale; current_version_id=ver-2'),
    { code: 'CONFLICT' },
  );
  vi.mocked(api.claimTaskArtifactVersion).mockRejectedValueOnce(conflict as never);

  // Readback returns the artifact now pointing at ver-2.
  vi.mocked(api.listTaskArtifacts).mockResolvedValue({
    artifacts: [{ ...artifactResponse().artifact, currentVersionId: 'ver-2', currentSeq: 2 }],
  } as never);
  vi.mocked(api.listTaskArtifactVersions).mockResolvedValue({
    versions: [
      artifactResponse().version,
      { ...artifactResponse().version, versionId: 'ver-2', seq: 2, parentVersionId: 'ver-1' },
    ],
  } as never);
  vi.mocked(api.getTaskArtifactVersionBody).mockResolvedValue({
    version: { ...artifactResponse().version, versionId: 'ver-2', seq: 2,
      sha256: createHash('sha256').update('# Site study (revised)').digest('hex'), size: 22n },
    body: '# Site study (revised)',
  } as never);

  const store = useTaskArtifactStore.getState();
  vi.mocked(api.claimTaskArtifactVersion).mockClear();
  vi.mocked(api.listTaskArtifacts).mockClear();
  vi.mocked(api.listTaskArtifactVersions).mockClear();
  let caught: unknown;
  try {
    await store.saveHumanEdit({
      conversationId,
      artifactId: 'art-1',
      expectedBaseVersionId: 'ver-1',
      body: 'my conflicting edit',
    });
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(ArtifactStaleBaseError);
  expect((caught as ArtifactStaleBaseError).currentVersionId).toBe('ver-2');

  // Exactly one claim attempt; no fabricated success version.
  expect(api.claimTaskArtifactVersion).toHaveBeenCalledTimes(1);
  // The store re-read both the artifact list and its detail (current version).
  expect(api.listTaskArtifacts).toHaveBeenCalled();
  expect(api.listTaskArtifactVersions).toHaveBeenCalledWith('art-1');
});
