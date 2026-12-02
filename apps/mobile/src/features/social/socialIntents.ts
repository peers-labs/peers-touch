import type {
  PrivateCommentIntent,
  PrivateCommentPage,
  PrivateCommentSubmitResult,
  PrivateMomentFileIntent,
  PrivateMomentProjection,
  PrivateMomentReadProjection,
  PrivateSocialReconciliationReport,
} from '../../services/mobileCommands';
import type {
  CommandOutcome,
} from '../../services/gateways/gatewayTypes';
import type {
  CommentCreatedResult,
  CommentsPage,
  MomentCreatedResult,
  ReactionToggleResult,
} from '../../services/gateways/momentsGateway';
import type { MobileMomentDraft } from './socialApiTypes';
import type { Post } from '../../gen/proto/domain/social/post_pb';

export interface SocialMomentPublishIntent {
  readonly draftId: string;
  readonly draftRevision: number;
  readonly draft: MobileMomentDraft;
  readonly privateFiles?: readonly PrivateMomentFileIntent[];
}

export type SocialMomentPublishResult =
  | {
    readonly route: 'PUBLIC';
    readonly outcome: CommandOutcome<MomentCreatedResult>;
  }
  | {
    readonly route: 'PRIVATE';
    readonly projection: PrivateMomentProjection;
  };

export interface SocialIntentPort {
  refreshPublicFeed(scope?: 'home' | 'explore'): Promise<boolean>;
  publishMoment(intent: SocialMomentPublishIntent): Promise<SocialMomentPublishResult>;
  openPublicOriginal(reference: string): Promise<string>;
  updatePublicMomentText(
    postId: string,
    text: string,
    operationId: string,
  ): Promise<CommandOutcome<Post>>;
  setPublicReaction(
    postId: string,
    reactionKind: number,
    active: boolean,
  ): Promise<CommandOutcome<ReactionToggleResult>>;
  createPublicComment(
    postId: string,
    content: string,
    replyToCommentId?: string,
  ): Promise<CommandOutcome<CommentCreatedResult>>;
  readPublicComments(
    postId: string,
    cursor?: string,
    limit?: number,
  ): Promise<CommandOutcome<CommentsPage>>;
  react(postId: string, reactionKind: number): Promise<boolean>;
  reactComment(postId: string, commentId: string): Promise<boolean>;
  retryCommentReaction(postId: string, commentId: string): Promise<boolean>;
  comment(
    postId: string,
    content: string,
    replyToCommentId?: string,
  ): Promise<boolean>;
  deleteMoment(postId: string): Promise<boolean>;
  deleteComment(postId: string, commentId: string): Promise<boolean>;
  retry(): Promise<boolean>;

  readPrivate(postId: string): Promise<PrivateMomentReadProjection>;
  openPrivateMedia(
    postId: string,
    objectId: string,
  ): Promise<PrivateMomentReadProjection>;
  recoverPrivate(postId: string, recoveryEpoch?: number): Promise<PrivateMomentReadProjection>;
  submitPrivateComment(
    intent: PrivateCommentIntent,
  ): Promise<PrivateCommentSubmitResult>;
  readPrivateComments(
    postId: string,
    cursor?: string,
    limit?: number,
  ): Promise<PrivateCommentPage>;
  reconcilePrivate(): Promise<PrivateSocialReconciliationReport | null>;
}
