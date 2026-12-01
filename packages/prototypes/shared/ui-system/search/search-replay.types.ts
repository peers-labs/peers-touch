/**
 * Portal-local, inert Journey inputs. Never imported by the shared surface or
 * production app. Static SearchSurfaceCapture is deliberately a separate type.
 */
import type { SearchSurfaceCapture } from '@peers-touch/ui-composite';
import type { ChatMessage, Conversation, ThreadReply } from '../chat/chat-data';
import type { SettingsGroup, SettingsSectionKey } from '../settings/SettingsFeature';
import type { SocialDestination, SocialProjection } from './search-replay-social.types';

export type ArtifactRef = {
  artifactKind: 'acceptance-artifact-ref'; workspaceId: string; gateId: string;
  runId: string; path: string; sha256: string; mediaType: string;
};
/** Original JSON ResourceRef. Social parent refs omit revision; displayed root
 * refs must have their actual revision (enforced by row admission).
 */
export type CapturedResourceRef = {
  kind: string; id: string; conversationId?: string; messageId?: string;
  targetPage?: string; authorityNamespace: string; contentRevision?: string;
  anchor?: { kind: string; id: string }; parent?: CapturedResourceRef;
};
/** Original Native Query observations. These IDs are not Portal sessions. */
export type CapturedReadOperation = {
  requestId: string; identity: string; partition: string;
  sources: {
    sourceId: string; bindingId?: string; sourceRevision?: string; readScope?: string;
    policyRevision?: string; state?: string; extent?: string; noStore?: boolean;
  }[];
  query: string; mode: 'suggest' | 'submit'; filter: string; locale: string;
  cursor: string; refresh: boolean;
};
export type CapturedRowRead = {
  requestId: string; rowKey: string; sourceId: string;
  resource: CapturedResourceRef; stage: 'progressive' | 'final';
};
export type CapturedReadObservation = {
  responseRead: CapturedReadOperation | null;
  reads: CapturedReadOperation[]; rows: CapturedRowRead[];
};
/** Formatter evidence is separate from whether the original DOM was mounted. */
export type MessagingTimeEvidence = {
  owner: 'desktop.chatMessageModel.formatChatMessageTime';
  surface: 'main' | 'thread'; messageId: string; senderPtid: string; sentAtMs: number;
  resolved: string; domState: 'mounted' | 'not-mounted' | 'not-on-surface';
  domAt: { status: 'acquired'; value: string } | { status: 'unknown' };
};
export type MessagingWindowTimeEvidence = {
  originalRequestId: string; main: MessagingTimeEvidence[];
  /** Original prototype root has no timestamp UI; retain comparison evidence. */
  thread?: { rootId: string; root: MessagingTimeEvidence; replies: MessagingTimeEvidence[] };
};
export type MessagingProjection = {
  kind: 'messaging'; objectKey: string; actorId: string; activationId: string;
  revision: string; authorityNamespace: string; sourceId: string;
  retention: 'fixture-presentation-only'; completeness: 'opened-context-complete';
  conversation: Conversation; messages: ChatMessage[];
  threads: Record<string, ThreadReply[]>; provenance: ArtifactRef[];
  timeEvidence: MessagingWindowTimeEvidence[];
  openedBy: {
    originalRequestId: string; frameId: string; readRequestId: string; rowKey: string;
    destination: MessagingDestination; resolved: CapturedResourceRef; provenance: ArtifactRef[];
  }[];
};
export type SettingsProjection = {
  kind: 'settings'; objectKey: string; revision: string;
  destination: { group: SettingsGroup; section: SettingsSectionKey };
  provenance: ArtifactRef[];
};
export type OwnerProjection = MessagingProjection | SettingsProjection | SocialProjection;
export type MessagingDestination =
  | { kind: 'conversation'; conversationId: string; messageId?: string }
  | { kind: 'thread'; conversationId: string; rootId: string; replyId: string };
export type CapturedTarget = {
  frameId: string; rowKey: string; objectKey: string;
} & (
  | { binding: 'messaging.device.open'; originalRequestId: string; sourceId: string; readRequestId: string;
      requested: CapturedResourceRef;
      resolved: CapturedResourceRef; destination: MessagingDestination }
  | { binding: 'prototype.settings';
      /** This operation is local navigation, never a content Open. */
      originalRequestId?: never; navigationSequence: number; navigationRef: ArtifactRef;
      destination: { kind: 'settings'; group: SettingsGroup; section: SettingsSectionKey } }
  | { binding: 'social.device.open' | 'social.station.public.open'; originalRequestId: string; sourceId: string;
      readRequestId: string; requested: CapturedResourceRef; resolved: CapturedResourceRef;
      destination: SocialDestination }
);
export type CapturedFrame = {
  id: string; revision: number; mode: 'suggest' | 'submit' | 'functions'; filter: string;
  /** Actual original viewport; assembled journals retain it on every frame. */
  viewport?: { width: number; height: number };
  readObservation: CapturedReadObservation | null;
  presentation: SearchSurfaceCapture; nativeObservationRef: ArtifactRef;
  targets: CapturedTarget[];
  /** Explicit original refusals; never silently replace a row with seed data. */
  refusals?: {
    rowKey: string; originalRequestId?: string; readRequestId?: string;
    outcome: Exclude<OpenOutcome['outcome'], 'accepted'>;
  }[];
  continuation?: string;
};
export type RecordedIntent =
  | { kind: 'query'; value: string; admitted: boolean }
  | { kind: 'filter'; filterId: string }
  | { kind: 'submit' | 'refresh' | 'retry' }
  | { kind: 'more'; continuation: string };
export type CapturedAction = {
  sequence: number; identity: string; intent: RecordedIntent;
  query: string; mode: 'suggest' | 'submit' | 'functions'; filter: string;
  outcome: 'settled' | 'retryable' | 'denied' | 'cancelled';
  errorKey: string | null; truncated: boolean;
  calls: (Omit<CapturedReadOperation, 'partition' | 'sources'> & {
    outcome: 'pending' | 'succeeded' | 'failed'; responseRead: CapturedReadOperation | null;
  })[];
};
export type CapturedActionInterval = {
  fromSequence: number; toSequence: number; intent: RecordedIntent;
  actions: CapturedAction[]; requestIds: string[]; outcome: CapturedAction['outcome'];
};
export type RecordedTransition = {
  id: string; generation: number; fromFrameId: string; fromFrameRevision: number;
  /** Actual calls started by this action; empty for cached/local responses. */
  requestIds: string[];
  intent: RecordedIntent; frameIds: string[];
  outcome: 'settled' | 'retryable' | 'denied' | 'cancelled';
  nativeActionRef: ArtifactRef; nativeObservationRefs: ArtifactRef[];
};
export type CaptureIdentity = {
  /** sourceDigest is the original workspaceDigest: clean or sha256:<hex>. */
  captureId: string; nativeCommit: string; nativeBuildDigest: string; sourceDigest: string;
  reportRef: ArtifactRef; reportStatus: 'PASS' | 'FAIL' | 'BLOCKED';
  actorId: string; activationId: string; fixtureEpoch: string;
  readIdentity: string;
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
  frameId: string; rowKey: string; originalRequestId: string; readRequestId?: string;
  outcome: OpenOutcome['outcome']; originalResolveRef?: ArtifactRef;
  originalOpenRef: ArtifactRef; destinationRefs: ArtifactRef[];
  returned?: RecordedReturn;
};
export type RecordedReturn = {
  frameId: string; originalReturnRef: ArtifactRef; beforeObservationRef: ArtifactRef;
  ownerObservationRef: ArtifactRef;
  context: { query: string; filter: string; selectedRowKey: string; scrollTop: number };
};
/** Defined by the original Gate before sample writes, not by recorded entries. */
export type OriginalReplayRequirements = {
  version: 1; scriptId: string; assertions: string[];
  operations: (
    | { id: string; kind: 'content-open'; sampleKey: string }
    | { id: string; kind: 'function-navigation'; rowKey: string }
  )[];
};
export type OriginalReplayTrajectory = {
  requirements: OriginalReplayRequirements;
  bindings: { stepId: string; frameId: string; rowKey: string;
    originalRequestId?: string; navigationSequence?: number }[];
};
/** Every recorded content body has its pre-write/write/original-readback link. */
export type CommonContentObject = {
  objectKey: string; originalRequestId: string; targetObservationRef: ArtifactRef;
  bodies: {
    id: string; sampleKey: string; receiptRef: ArtifactRef; readbackRef: ArtifactRef;
    parentReceiptRef?: ArtifactRef;
  }[];
};
export type PrototypeSearchReplay = {
  version: 1; identity: CaptureIdentity;
  integrity: { assembledBy: 'device-search-journey';
    verifiedArtifacts: { ref: ArtifactRef; sha256: string }[] };
  /** Frames retain the original observation order, including cached displays. */
  initialFrameId: string; frames: CapturedFrame[];
  objects: OwnerProjection[]; transitions: RecordedTransition[]; opens: RecordedOpen[];
  /** Required for final-report assembly; direct diagnostic captures prove only
   * their explicit rows/actions, never a complete original Journey. */
  originalTrajectory?: OriginalReplayTrajectory;
  commonFixture?: {
    inputRef: ArtifactRef;
    rows: {
      frameId: string; rowKey: string; sampleKey: string;
      receiptRef: ArtifactRef; readbackRef: ArtifactRef;
      parentReceiptRef?: ArtifactRef; ownerObservationRef: ArtifactRef;
    }[];
    objects?: CommonContentObject[];
  };
};
export type OpenRequest = {
  id: number; captureId: string; generation: number; actorId: string; activationId: string;
  frameId: string; frameRevision: number; target: ReplayTarget;
  saved: { query: string; filterId: string; functionsMode: boolean;
    selectedKey: string | null; scrollTop: number; frameId: string };
};
/** Ordinary prototype demos have no native provenance or evidence identity. */
export type PrototypeSearchDemo = {
  version: 1; kind: 'prototype-search-demo'; id: string; generation: number;
  initialFrameId: string;
  frames: (Omit<CapturedFrame, 'nativeObservationRef' | 'targets' | 'readObservation'> & { targets: DemoTarget[] })[];
  objects: Omit<MessagingProjection, 'provenance' | 'retention' | 'completeness'
    | 'authorityNamespace' | 'sourceId' | 'revision' | 'openedBy' | 'timeEvidence'>[];
  transitions: Omit<RecordedTransition, 'nativeActionRef' | 'nativeObservationRefs' | 'requestIds'>[];
};
export type DemoTarget = {
  frameId: string; rowKey: string; objectKey: string;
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
  native: boolean;
  objects: (Pick<MessagingProjection,
    'objectKey' | 'actorId' | 'activationId' | 'conversation' | 'messages' | 'threads'>
    & { openedBy?: MessagingProjection['openedBy'] })[];
};
export type AnchorRequest = { requestId: number; messageId?: string; rootId?: string; replyId?: string };
