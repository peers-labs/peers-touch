/**
 * Portal-local, inert Journey inputs. Never imported by the shared surface or
 * production app. Static SearchSurfaceCapture is deliberately a separate type.
 */
import type { SearchSurfaceCapture } from '@peers-touch/ui-composite';
import type { ChatMessage, Conversation, ThreadReply } from '../chat/chat-data';
import type { SettingsGroup, SettingsSectionKey } from '../settings/SettingsFeature';

export type ArtifactRef = {
  artifactKind: 'acceptance-artifact-ref'; workspaceId: string; gateId: string;
  runId: string; path: string; sha256: string; mediaType: string;
};
/** JSON projection of search.proto ResourceRef; not a parsed row key. */
export type CapturedResourceRef = {
  kind: string; id: string; conversationId?: string; messageId?: string;
  targetPage?: string; authorityNamespace: string; contentRevision: string;
  anchor?: { kind: string; id: string }; parent?: CapturedResourceRef;
};
export type MessagingProjection = {
  kind: 'messaging'; key: string; actorId: string; activationId: string;
  revision: string; authorityNamespace: string; sourceId: string;
  retention: 'fixture-presentation-only'; completeness: 'opened-context-complete';
  conversation: Conversation; messages: ChatMessage[];
  threads: Record<string, ThreadReply[]>; provenance: ArtifactRef[];
  openedBy: {
    originalRequestId: string; frameId: string; querySessionId: string; rowKey: string;
    destination: MessagingDestination; resolved: CapturedResourceRef; provenance: ArtifactRef[];
  }[];
};
export type SettingsProjection = {
  kind: 'settings'; key: string; revision: string;
  destination: { group: SettingsGroup; section: SettingsSectionKey };
  provenance: ArtifactRef[];
};
export type OwnerProjection = MessagingProjection | SettingsProjection;
export type MessagingDestination =
  | { kind: 'conversation'; conversationId: string; messageId?: string }
  | { kind: 'thread'; conversationId: string; rootId: string; replyId: string };
export type CapturedTarget = {
  frameId: string; querySessionId: string; rowKey: string; objectKey: string; originalRequestId: string;
} & (
  | { binding: 'messaging.device.open'; sourceId: string;
      resolved: CapturedResourceRef; destination: MessagingDestination }
  | { binding: 'prototype.settings';
      destination: { kind: 'settings'; group: SettingsGroup; section: SettingsSectionKey } }
);
export type CapturedFrame = {
  id: string; revision: number; querySessionId: string; requestId: string;
  presentation: SearchSurfaceCapture; nativeObservationRef: ArtifactRef;
  targets: CapturedTarget[];
  /** Explicit original refusals; never silently replace a row with seed data. */
  refusals?: {
    rowKey: string; originalRequestId?: string;
    outcome: Exclude<OpenOutcome['outcome'], 'accepted'>;
  }[];
  continuation?: string;
};
export type RecordedIntent =
  | { kind: 'query'; value: string; admitted: boolean }
  | { kind: 'filter'; filterId: string }
  | { kind: 'submit' | 'refresh' | 'retry' }
  | { kind: 'more'; continuation: string };
export type RecordedTransition = {
  id: string; generation: number; fromFrameId: string; querySessionId: string;
  requestId: string; responseQuerySessionId: string; intent: RecordedIntent; frameIds: string[];
  outcome: 'settled' | 'retryable' | 'denied' | 'cancelled';
  nativeActionRef: ArtifactRef; nativeObservationRefs: ArtifactRef[];
};
export type CaptureIdentity = {
  captureId: string; nativeCommit: string; nativeBuildDigest: string; sourceDigest: string;
  reportRef: ArtifactRef; reportStatus: 'PASS' | 'FAIL' | 'BLOCKED';
  actorId: string; activationId: string; fixtureEpoch: string;
  fixtureKind: 'synthetic-acceptance'; scenarioId: string; scriptId: string;
  generation: number; viewport: { width: number; height: number };
  locale: string; theme: 'light' | 'dark'; exportPolicy: 'fixture-presentation-only';
};
export type OpenOutcome = {
  requestId: number; captureId: string; generation: number; frameId: string;
  destinationKey: string;
  outcome: 'accepted' | 'unavailable' | 'denied' | 'unsupported' | 'retryable'
    | 'cancelled' | 'stale' | 'timed-out';
  anchorId?: string;
};
export type RecordedOpen = {
  captureId: string; generation: number; actorId: string; activationId: string;
  querySessionId: string; frameId: string; rowKey: string; originalRequestId: string;
  outcome: OpenOutcome['outcome']; originalResolveRef?: ArtifactRef;
  originalOpenRef: ArtifactRef; destinationRefs: ArtifactRef[];
};
export type PrototypeSearchReplay = {
  version: 1; identity: CaptureIdentity;
  integrity: { assembledBy: 'device-search-journey';
    verifiedArtifacts: { ref: ArtifactRef; sha256: string }[] };
  initialFrameId: string; frames: CapturedFrame[];
  objects: OwnerProjection[]; transitions: RecordedTransition[]; opens: RecordedOpen[];
};
export type OpenRequest = {
  id: number; captureId: string; generation: number; actorId: string; activationId: string;
  frameId: string; querySessionId: string; target: ReplayTarget;
  saved: { query: string; filterId: string; functionsMode: boolean;
    selectedKey: string | null; scrollTop: number; frameId: string };
};
/** Ordinary prototype demos have no native provenance or evidence identity. */
export type PrototypeSearchDemo = {
  version: 1; kind: 'prototype-search-demo'; id: string; generation: number;
  initialFrameId: string;
  frames: (Omit<CapturedFrame, 'nativeObservationRef' | 'targets'> & { targets: DemoTarget[] })[];
  objects: Omit<MessagingProjection, 'provenance' | 'retention' | 'completeness'
    | 'authorityNamespace' | 'sourceId' | 'revision' | 'openedBy'>[];
  transitions: Omit<RecordedTransition, 'nativeActionRef' | 'nativeObservationRefs'>[];
};
export type DemoTarget = {
  frameId: string; querySessionId: string; rowKey: string; objectKey: string;
  binding: 'prototype.messaging'; destination: MessagingDestination;
};
export type ReplayTarget = CapturedTarget | DemoTarget;
export type ReplayInput = PrototypeSearchReplay | PrototypeSearchDemo;
export function replayIdentity(input: ReplayInput) {
  return 'identity' in input ? input.identity : {
    captureId: input.id, generation: input.generation,
    actorId: input.objects[0]?.actorId ?? 'prototype-demo',
    activationId: input.objects[0]?.activationId ?? 'prototype-demo',
  };
}
export type ChatProjectionInput = {
  captureId: string; generation: number; actorId: string; activationId: string;
  objects: Pick<MessagingProjection, 'key' | 'conversation' | 'messages' | 'threads'>[];
};
export type AnchorRequest = { requestId: number; messageId?: string; rootId?: string; replyId?: string };
