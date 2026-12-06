import { afterEach, expect, it, vi } from 'vitest';
import { create, fromBinary } from '@bufbuild/protobuf';
import { NativeArtifactSourceSchema, TurnArtifactSchema, ToolArtifactRole } from '../gen/proto/domain/agent/agent_pb';
import { projectTurnArtifact, artifactScope, useChatArtifactStore, nativeCaptureKey } from './chatArtifacts';
import { api } from '../services/desktop_api';
import { useSessionStore } from './session';
import { turnReadingKey, useChatTurnReadingStore } from './chatTurnReading';
import { consumeTurnReading, emptyTurnReading } from './streaming/orderedTurnReading';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('../runtimes/chatRuntime', () => ({ refreshAgentTurnReading: refresh }));

afterEach(() => {
  vi.restoreAllMocks(); refresh.mockReset(); useChatArtifactStore.getState().clear();
  useChatTurnReadingStore.setState({ scope: null, records: {} });
});

function nativeOriginal() {
  return create(TurnArtifactSchema, {
    artifactId: 'native-original', conversationId: 'topic', turnId: 'turn', agentId: 'agent',
    name: 'page.html', mimeType: 'text/html', size: 12n, sha256: '1'.repeat(64),
    locator: { stationObjectRef: 'private/original' },
    nativeSource: {
      conversationId: 'topic', turnId: 'turn', attemptId: 'attempt',
      nativeThreadId: 'native-thread', nativeTurnId: 'native-turn', nativeItemId: 'native-item',
      originalEventSeq: 5n, originalItemSha256: '2'.repeat(64), outputReference: 'after/page.html',
      role: ToolArtifactRole.AFTER, executionLocation: { kind: 2, deviceId: 'device', resourceIntegrityHash: '3'.repeat(64) },
    },
    resourceBundle: { entryPath: 'pages/page.html', sha256: '4'.repeat(64) },
  });
}

it('retains the exact native attempt, location and bundle through original read scope', () => {
  const original = nativeOriginal();
  const row = projectTurnArtifact(original, 'device', 'topic');
  expect(row.localAvailable).toBe(false);
  expect(row.resourceBundle).toEqual(original.resourceBundle);
  expect(fromBinary(NativeArtifactSourceSchema,
    new Uint8Array(artifactScope(row, 'topic').expected_native_source))).toEqual(original.nativeSource);
  expect(() => artifactScope(row, 'other-topic')).toThrow('selected task');
});

it('retains exec originals without inventing a native Turn identifier', () => {
  const original = nativeOriginal();
  original.nativeSource!.nativeTurnId = '';
  const row = projectTurnArtifact(original, 'device', 'topic');
  const source = fromBinary(NativeArtifactSourceSchema,
    new Uint8Array(artifactScope(row, 'topic').expected_native_source));
  expect(source.nativeTurnId).toBe('');
  expect(source.nativeThreadId).toBe('native-thread');
  expect(source.nativeItemId).toBe('native-item');
  original.nativeSource!.nativeThreadId = '';
  expect(() => projectTurnArtifact(original, 'device', 'topic')).toThrow('native resource source');
});

function pendingOriginal() {
  const input = { conversationId: 'topic', turnId: 'turn', attemptId: 'attempt', originalEventSeq: 5 };
  useSessionStore.setState({ sessionEpoch: 1 });
  const delivery = {
    transport: 'station-sse' as const, ptid: 'actor', conversationId: 'topic', turnId: 'turn', sequence: 5,
    rawPayload: { eventType: 'external_activity', data: { attemptId: 'attempt',
      error: 'native_output_capture_pending', result: JSON.stringify({
        id: 'native-item', kind: 'file_change', status: 'completed', title: 'File change',
        native_item: { method: 'exec/item.completed', outputs: [{ reference: 'after/page.html', error: 'unavailable' }] },
      }) } },
  };
  const record = { ...consumeTurnReading(emptyTurnReading(), delivery), phase: 'ready' as const, terminal: true };
  useChatTurnReadingStore.setState({
    scope: { actorId: 'actor', stationPeerId: 'station', epoch: 1 },
    records: { [turnReadingKey('topic', 'turn')]: record },
  });
  vi.spyOn(api, 'accountGetDeviceId').mockResolvedValue({ device_id: 'device' } as never);
  return input;
}

it('recaptures by original event once, retains other Turns and refreshes the original reading owner', async () => {
  const input = pendingOriginal();
  const other = { ...projectTurnArtifact(nativeOriginal(), 'device', 'topic'), id: 'other', turnId: 'other-turn' };
  useChatArtifactStore.setState({ byConversationId: { topic: [other] } });
  let resolve!: (value: Awaited<ReturnType<typeof api.retryNativeArtifactCapture>>) => void;
  const retry = vi.spyOn(api, 'retryNativeArtifactCapture').mockImplementation(() => new Promise(done => { resolve = done; }));
  const first = useChatArtifactStore.getState().retryNativeCapture(input);
  await useChatArtifactStore.getState().retryNativeCapture(input);
  expect(retry).toHaveBeenCalledExactlyOnceWith(input);
  resolve({ artifacts: [nativeOriginal()], pending: false } as never);
  await first;
  expect(useChatArtifactStore.getState().byConversationId.topic.map(item => item.id)).toEqual(['other', 'native-original']);
  expect(useChatArtifactStore.getState().nativeCaptures[nativeCaptureKey(input)]).toEqual({ loading: false, pending: false });
  expect(refresh).toHaveBeenCalledExactlyOnceWith('topic', 'turn');
  expect(useChatTurnReadingStore.getState().records[turnReadingKey('topic', 'turn')].terminal).toBe(true);
});

it('rejects a foreign capture source before requesting or changing any artifact', async () => {
  const input = pendingOriginal();
  const retry = vi.spyOn(api, 'retryNativeArtifactCapture');
  await expect(useChatArtifactStore.getState().retryNativeCapture({ ...input, attemptId: 'foreign' })).rejects.toThrow('original scoped event');
  expect(retry).not.toHaveBeenCalled();
});

it('keeps newly captured files when an older artifact list completes later', async () => {
  const input = pendingOriginal();
  let finishList!: (value: Awaited<ReturnType<typeof api.listAgentTurnArtifacts>>) => void;
  vi.spyOn(api, 'listAgentTurnArtifacts').mockImplementation(() => new Promise(done => { finishList = done; }));
  const oldList = useChatArtifactStore.getState().load('topic');
  vi.spyOn(api, 'retryNativeArtifactCapture').mockResolvedValue({ artifacts: [nativeOriginal()], pending: false } as never);
  await useChatArtifactStore.getState().retryNativeCapture(input);
  finishList({ artifacts: [] } as never);
  await oldList;
  expect(useChatArtifactStore.getState().byConversationId.topic.map(artifact => artifact.id)).toEqual(['native-original']);
  expect(useChatArtifactStore.getState().loadingConversationId).toBeNull();
});

it('drops a capture response after reset and retains files when the original read fails', async () => {
  const input = pendingOriginal();
  let resolve!: (value: Awaited<ReturnType<typeof api.retryNativeArtifactCapture>>) => void;
  const retry = vi.spyOn(api, 'retryNativeArtifactCapture').mockImplementation(() => new Promise(done => { resolve = done; }));
  const pending = useChatArtifactStore.getState().retryNativeCapture(input);
  useChatArtifactStore.getState().clear();
  resolve({ artifacts: [nativeOriginal()], pending: false } as never);
  await pending;
  expect(useChatArtifactStore.getState().byConversationId).toEqual({});
  expect(useChatArtifactStore.getState().nativeCaptures).toEqual({});
  expect(refresh).not.toHaveBeenCalled();
  const retained = projectTurnArtifact(nativeOriginal(), 'device', 'topic');
  useChatArtifactStore.setState({ byConversationId: { topic: [retained] } });
  retry.mockRejectedValue(new Error('Original workspace permission expired'));
  await expect(useChatArtifactStore.getState().retryNativeCapture(input)).rejects.toThrow('permission expired');
  expect(useChatArtifactStore.getState().byConversationId.topic).toEqual([retained]);
  expect(useChatArtifactStore.getState().nativeCaptures[nativeCaptureKey(input)]).toEqual({
    loading: false, pending: true, error: 'Original workspace permission expired',
  });
});

it('refuses native artifacts with foreign custody, missing evidence or invented device ToolCalls', () => {
  for (const corrupt of [
    (artifact: ReturnType<typeof nativeOriginal>) => { artifact.nativeSource!.conversationId = 'foreign'; },
    (artifact: ReturnType<typeof nativeOriginal>) => { artifact.nativeSource!.originalEventSeq = 0n; },
    (artifact: ReturnType<typeof nativeOriginal>) => { artifact.nativeSource!.executionLocation = undefined; },
    (artifact: ReturnType<typeof nativeOriginal>) => { artifact.nativeSource!.role = ToolArtifactRole.BEFORE; },
    (artifact: ReturnType<typeof nativeOriginal>) => { artifact.locator!.clientLocalRef = artifact.artifactId; },
    (artifact: ReturnType<typeof nativeOriginal>) => { artifact.toolCallId = 'fabricated'; },
    (artifact: ReturnType<typeof nativeOriginal>) => { artifact.locator!.stationObjectRef = ''; },
  ]) {
    const artifact = nativeOriginal();
    corrupt(artifact);
    expect(() => projectTurnArtifact(artifact, 'device', 'topic')).toThrow('native resource source');
  }
});

it('opens native originals through verified download without requiring an invented local reference', async () => {
  const row = projectTurnArtifact(nativeOriginal(), 'device', 'topic');
  useChatArtifactStore.setState({ byConversationId: { topic: [row] } });
  const download = vi.spyOn(api, 'downloadAgentTurnArtifact').mockResolvedValue(undefined as never);
  await useChatArtifactStore.getState().openLocal(row);
  expect(download).toHaveBeenCalledWith(row.id, artifactScope(row, 'topic'));
});
