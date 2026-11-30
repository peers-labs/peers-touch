/** Inert fields copied from the original, already opened Social owners. */
import type { ArtifactRef, CapturedResourceRef } from './search-replay.types';

export type Acquired<T> = { status: 'acquired'; value: T } | { status: 'unknown' };
export type SocialDestination = { kind: 'social'; postId: string; commentId?: string };
export type SocialReaction = { kind: number; count: string; reactedByViewer: boolean };
/** Resolved values observed on the original card, never recomputed by Portal. */
export type SocialDisplay = {
  name: Acquired<string>; tone: Acquired<string>; glyph: Acquired<string>; time: Acquired<string>;
  dateTime: Acquired<string>; timeTitle: Acquired<string>;
};
export type SocialAuthor = {
  actorId: string; isSelf: boolean; profileAcquired: boolean;
  name: Acquired<string>; avatar: Acquired<string>;
  stationId: Acquired<string>; stationName: Acquired<string>;
};
export type SocialPost = {
  id: string; authorId: string; text: string; contentKind: 'TEXT'; state: string;
  generation: Acquired<string>; createdAtMillis: Acquired<number>;
  audienceKind: Acquired<string | number>; commentsCount: Acquired<string>;
  reactions: Acquired<SocialReaction[]>; display: SocialDisplay; trust: Acquired<string[]>;
};
export type SocialComment = {
  id: string; postId: string; authorId: string; replyToCommentId: string; text: string;
  generation: Acquired<string>; createdAtMillis: Acquired<number>;
  reactions: Acquired<SocialReaction[]>; likesCount: Acquired<string>;
  isLiked: Acquired<boolean>; repliesCount: Acquired<string>; display: SocialDisplay;
};
export type SocialWindow = {
  loaded: Acquired<boolean>; loading: Acquired<boolean>; hasMore: Acquired<boolean>;
  nextCursor: Acquired<string>; state: Acquired<string>; errorCode: Acquired<string>;
};
export type SocialProjection = {
  kind: 'social'; key: string; actorId: string; activationId: string;
  revision: string; authorityNamespace: string; sourceId: string; noStore: boolean;
  retention: 'fixture-presentation-only'; completeness: 'opened-context-complete';
  post: SocialPost; comments: SocialComment[]; authors: SocialAuthor[]; viewer: SocialAuthor; window: SocialWindow;
  provenance: ArtifactRef[];
  openedBy: {
    originalRequestId: string; originalGeneration: number; frameId: string;
    readRequestId: string; rowKey: string; destination: SocialDestination;
    resolved: CapturedResourceRef; provenance: ArtifactRef[];
  }[];
};
export type SocialProjectionInput = {
  captureId: string; generation: number; actorId: string; activationId: string;
  objects: SocialProjection[];
};
export type SocialNavigationRequest = {
  nonce: number; kind: 'social'; captureId: string; generation: number;
  actorId: string; activationId: string; objectKey: string; postId: string; commentId?: string;
  originalRequestId: string; frameId: string; readRequestId: string; rowKey: string;
};
/** Every body in the recorded window has its own pre-write/write/readback link. */
export type SocialCommonObject = {
  objectKey: string; originalRequestId: string; targetObservationRef: ArtifactRef;
  bodies: {
    id: string; sampleKey: string; receiptRef: ArtifactRef; readbackRef: ArtifactRef;
    parentReceiptRef?: ArtifactRef;
  }[];
};
