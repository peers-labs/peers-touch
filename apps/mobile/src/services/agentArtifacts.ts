import { invoke } from '@tauri-apps/api/core';
import type { MobileAuthSession } from '../features/auth/authSession';
import { createNativeMediaRequestId } from './mobileCommands';

export interface AgentArtifactTarget {
  conversationId: string;
  artifactId: string;
  versionId: string;
}
export interface AgentArtifactReadback {
  state: 'ready' | 'completed' | 'cancelled' | 'failed' | 'unavailable';
  reason: string;
  name: string;
  contentType: string;
  text: string | null;
}
export const agentArtifactPort = {
  requestId: createNativeMediaRequestId,
  execute: (session: MobileAuthSession, requestId: string, target: AgentArtifactTarget,
    operation: 'read' | 'download' | 'share') => invoke<AgentArtifactReadback>('agent_artifact', {
    input: { stationPeerId: session.stationPeerId, actorPtid: session.actorRef.ptid,
      sessionId: session.sessionId, requestId, target, operation },
  }),
  cancel: (requestId: string) => invoke<void>('agent_artifact_cancel', { requestId }),
};
export type AgentArtifactPort = typeof agentArtifactPort;
