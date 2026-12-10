import { fromBinary } from '@bufbuild/protobuf';
import { invoke } from '@tauri-apps/api/core';
import type { MobileAuthSession } from '../features/auth/authSession';
import { AgentAttachmentRefSchema } from '../gen/proto/domain/agent/agent_pb';
import { createNativeMediaRequestId, pickNativeMedia } from './mobileCommands';

export type AgentPickerCapability = 'photo_library' | 'camera' | 'document';
export const agentMaterialPort = {
  async pick(session: MobileAuthSession, capability: AgentPickerCapability) {
    return pickNativeMedia({
      stationPeerId: session.stationPeerId, actorPtid: session.actorRef.ptid, sessionId: session.sessionId,
      requestId: createNativeMediaRequestId(), surfaceKind: 'agent_attachment', capability,
      deadlineMs: Date.now() + 5 * 60_000, acceptedMediaKinds: capability === 'document' ? ['image', 'file'] : ['image'],
      maxItemCount: 5, maxTotalBytes: 10 * 1024 * 1024,
    });
  },
  async transfer(session: MobileAuthSession, conversationId: string, handle: string, operation: 'upload' | 'resolve') {
    const result = await invoke<{ state: 'ready' | 'failed' | 'unknown'; errorKey: string; attachmentBytes: number[] }>(
      'agent_material', { input: { stationPeerId: session.stationPeerId, actorPtid: session.actorRef.ptid,
        sessionId: session.sessionId, conversationId, handle, operation } },
    );
    return { state: result.state, errorKey: result.errorKey,
      reference: result.state === 'ready' ? fromBinary(AgentAttachmentRefSchema, Uint8Array.from(result.attachmentBytes)) : undefined };
  },
  async discard(session: MobileAuthSession, conversationId: string, handle: string) {
    await invoke('agent_material', { input: { stationPeerId: session.stationPeerId, actorPtid: session.actorRef.ptid,
      sessionId: session.sessionId, conversationId, handle, operation: 'discard' } });
  },
};
export type AgentMaterialPort = typeof agentMaterialPort;
