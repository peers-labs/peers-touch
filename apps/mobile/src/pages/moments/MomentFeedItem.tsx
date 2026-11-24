import { useState, type ReactNode } from 'react';
import { MomentOriginalLink, MomentShareDialog } from '@peers-touch/ui';
import { publicPostReferenceParts } from '@peers-touch/client-social-feed';
import {
  Globe2,
  MessageCircle,
  MoreHorizontal,
  Share2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';

import { useMobileI18n } from '../../app/mobileI18n';
import { ReactionChip } from '../../components/reactions/ReactionChip';
import { ReactionPicker } from '../../components/reactions/ReactionPicker';
import { MOBILE_REACTION_CHOICES } from '../../components/reactions/reactionChoices';
import { MobileAvatar } from '../../components/MobileAvatar';
import { useSocialActorIdentity } from '../../features/social/useSocialActorIdentity';
import type {
  MomentPolicyState,
  ReactionMutationState,
} from '../../features/social/momentsFeedStore';
import type { SocialIntentPort } from '../../features/social/socialIntents';
import { buildSocialAudience } from '../../features/social/socialAudience';
import {
  ActivitySource_Kind,
  Audience_Kind,
  RelationshipReason_Kind,
  type FeedObjectExplanation,
  type Post,
} from '../../gen/proto/domain/social/post_pb';
import { MomentActionsSheet } from './MomentActionsSheet';
import { MomentContent, type OpenMomentMedia } from './MomentContent';
import { MomentTextEditor } from './MomentTextEditor';


function formatRelativeTime(
  timestampMs: number,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  const diffMs = Date.now() - timestampMs;
  const diffMinutes = Math.floor(diffMs / 60_000);
  const diffHours = Math.floor(diffMs / 3_600_000);
  const diffDays = Math.floor(diffMs / 86_400_000);
  if (diffMinutes < 1) return t('mobile.moments.time.justNow');
  if (diffMinutes < 60)
    return t('mobile.moments.time.minutesAgo', { count: diffMinutes });
  if (diffHours < 24)
    return t('mobile.moments.time.hoursAgo', { count: diffHours });
  return t('mobile.moments.time.daysAgo', { count: diffDays });
}

function reactionStatusKey(status: ReactionMutationState['status']): string {
  switch (status) {
    case 'pending':
      return 'mobile.moments.reaction.pending';
    case 'retrying':
      return 'mobile.moments.reaction.retrying';
    case 'unknown-outcome':
      return 'mobile.moments.reaction.unknownOutcome';
    case 'rejected':
      return 'mobile.moments.reaction.rejected';
    case 'rolled-back':
      return 'mobile.moments.reaction.rolledBack';
  }
}

function audienceLabelKey(kind: Audience_Kind): string {
  switch (kind) {
    case Audience_Kind.PUBLIC:
      return 'mobile.moments.audience.public';
    case Audience_Kind.FOLLOWERS:
      return 'mobile.moments.audience.followers';
    case Audience_Kind.CIRCLE:
      return 'mobile.moments.audience.circle';
    case Audience_Kind.GROUP:
      return 'mobile.moments.audience.group';
    case Audience_Kind.SELF:
      return 'mobile.moments.audience.self';
    case Audience_Kind.CUSTOM_ALLOW:
      return 'mobile.moments.audience.customAllow';
    case Audience_Kind.CUSTOM_DENY:
      return 'mobile.moments.audience.customDeny';
    case Audience_Kind.FRIENDS:
      return 'mobile.moments.audience.friends';
    default:
      return 'mobile.moments.audience.public';
  }
}

function relationshipReasonLabelKey(
  kind: RelationshipReason_Kind,
): string | null {
  switch (kind) {
    case RelationshipReason_Kind.RELATIONSHIP_REASON_SELF:
      return 'mobile.moments.reason.self';
    case RelationshipReason_Kind.RELATIONSHIP_REASON_FOLLOWING:
      return 'mobile.moments.reason.following';
    case RelationshipReason_Kind.RELATIONSHIP_REASON_FOLLOWER:
      return 'mobile.moments.reason.follower';
    case RelationshipReason_Kind.RELATIONSHIP_REASON_MUTUAL:
      return 'mobile.moments.reason.mutual';
    case RelationshipReason_Kind.RELATIONSHIP_REASON_CIRCLE:
      return 'mobile.moments.reason.circle';
    case RelationshipReason_Kind.RELATIONSHIP_REASON_MENTIONED:
      return 'mobile.moments.reason.mentioned';
    case RelationshipReason_Kind.RELATIONSHIP_REASON_PUBLIC_FEDERATED:
      return 'mobile.moments.reason.publicFederated';
    case RelationshipReason_Kind.RELATIONSHIP_REASON_PROFILE_VIEW:
      return 'mobile.moments.reason.profileView';
    default:
      return null;
  }
}

interface MomentFeedItemProps {
  readonly post: Post;
  readonly children?: ReactNode;
  readonly onReact: (postId: string, reactionKind: number) => void;
  readonly onOpenComments: (postId: string) => void;
  readonly onDelete?: (postId: string) => void;
  readonly onEdit?: SocialIntentPort['updatePublicMomentText'];
  readonly shareIntents?: Pick<SocialIntentPort, 'publishMoment' | 'openPublicOriginal'>;
  readonly onOpenOriginal?: (postId: string, publicFeedRef: string) => void;
  readonly deleteBusy?: boolean;
  readonly onOpenAuthor?: (actorPtid: string, federationId: string) => void;
  readonly onOpenMedia?: OpenMomentMedia;
  readonly reactionMutation?: ReactionMutationState;
  readonly explanation?: FeedObjectExplanation;
  readonly policyState?: MomentPolicyState;
  readonly reactionPickerOpen: boolean;
  readonly onReactionPickerOpenChange: (open: boolean) => void;
}

export function MomentFeedItem({
  post,
  children,
  onReact,
  onOpenComments,
  onDelete,
  onEdit,
  shareIntents,
  onOpenOriginal,
  deleteBusy = false,
  onOpenAuthor,
  onOpenMedia,
  reactionMutation,
  explanation,
  policyState = 'visible',
  reactionPickerOpen,
  onReactionPickerOpenChange,
}: MomentFeedItemProps) {
  const { t } = useMobileI18n();
  const [actions, setActions] = useState<'menu' | 'edit' | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const createdAtMs = post.createdAt
    ? Number(post.createdAt.seconds) * 1000
    : 0;
  const timeLabel = createdAtMs > 0 ? formatRelativeTime(createdAtMs, t) : '';
  const authorIdentity = useSocialActorIdentity({
    actorPtid: post.authorPtid || post.author?.id || '',
    avatar: post.author?.avatarUrl,
    displayName: post.author?.displayName,
    username: post.author?.username,
  });
  const authorName = authorIdentity.displayName || t('mobile.contacts.unknownUser');
  const source = explanation?.source;
  const sourceLabel =
    source?.stationDomain || post.author?.homeStationDomain || '';
  const sourceAndTime = [sourceLabel, timeLabel].filter(Boolean).join(' · ');
  const isRemote =
    source?.kind === ActivitySource_Kind.ACTIVITY_SOURCE_REMOTE ||
    Boolean(post.author?.homeStationDomain);
  const audienceKind =
    explanation?.audienceExplanation?.kind ??
    post.audience?.kind ??
    Audience_Kind.PUBLIC;
  const canEdit = onEdit && post.audience?.kind === Audience_Kind.PUBLIC && Boolean(post.publicFeedRef);
  const body = post.content;
  const canShare = shareIntents && audienceKind === Audience_Kind.PUBLIC
    && post.audience?.kind === Audience_Kind.PUBLIC && publicPostReferenceParts(post.publicFeedRef);
  const originalRef = audienceKind === Audience_Kind.PUBLIC && post.audience?.kind === Audience_Kind.PUBLIC
    && body.case === 'repostPost' ? body.value.originalPostId : '';
  const editText = body.case === 'repostPost' ? body.value.comment
    : body.value && 'text' in body.value ? body.value.text : '';
  const reasonKey = explanation?.relationshipReason
    ? relationshipReasonLabelKey(explanation.relationshipReason.kind)
    : null;
  const trustLabel = [
    t(audienceLabelKey(audienceKind)),
    reasonKey ? t(reasonKey) : sourceLabel,
  ]
    .filter(Boolean)
    .join(' · ');

  const visibleReactions = MOBILE_REACTION_CHOICES.flatMap((choice) => {
    const summary = post.reactions.find(({ kind }) => kind === choice.kind);
    return summary && summary.count > 0n ? [{ ...choice, summary }] : [];
  });
  const selectedEmojis = new Set(
    MOBILE_REACTION_CHOICES.filter((choice) =>
      post.reactions.some(
        (summary) =>
          summary.kind === choice.kind && summary.reactedByViewer,
      ),
    ).map((choice) => choice.emoji),
  );
  const reactionBusy =
    reactionMutation?.status === 'pending' ||
    reactionMutation?.status === 'retrying' ||
    reactionMutation?.status === 'unknown-outcome';
  const commentCount = Number(post.stats?.commentsCount ?? 0);

  if (policyState !== 'visible') {
    const blocked = policyState === 'blocked';
    return (
      <article
        className="moments-article moments-article--policy"
        data-product-surface="moments.policy-hidden"
      >
        <div className="moments-policy-inline" role="alert">
          <ShieldAlert size={24} strokeWidth={1.5} />
          <strong className="moments-policy-inline__title">
            {t(
              blocked
                ? 'mobile.moments.policy.blocked'
                : 'mobile.moments.policy.violation',
            )}
          </strong>
          <span className="moments-policy-inline__hint">
            {t(
              blocked
                ? 'mobile.moments.policy.blockedHint'
                : 'mobile.moments.policy.violationHint',
            )}
          </span>
        </div>
      </article>
    );
  }

  if (post.isDeleted) {
    return (
      <article className="moments-article">
        <span className="moments-article__deleted">{t('mobile.moments.detail.deleted')}</span>
      </article>
    );
  }

  return (
    <article
      className="moments-article"
      data-acceptance-id="social-moment-card"
      data-post-id={post.id}
      data-moment-content-kind={post.content.case ?? 'unknown'}
    >
      <div className="moments-author-row">
        <button
          type="button"
          className="moments-author"
          data-acceptance-id="social-moment-author"
          onClick={() =>
            onOpenAuthor?.(
              post.authorPtid || post.author?.id || '',
              post.author?.homeStationDomain || '',
            )
          }
          disabled={!onOpenAuthor}
        >
          <MobileAvatar
            identityKey={authorIdentity.actorPtid}
            src={authorIdentity.avatar}
            name={authorName}
            size={42}
          />
          <span>
            <strong>{authorName}</strong>
            {sourceAndTime ? <small>{sourceAndTime}</small> : null}
          </span>
        </button>
        {onDelete || canEdit ? (
          <button
            type="button"
            className="moments-more"
            data-acceptance-id="social-moment-actions"
            aria-label={t('mobile.moments.actions')}
            onClick={() => {
              onReactionPickerOpenChange(false);
              setActions('menu');
            }}
          >
            <MoreHorizontal size={18} />
          </button>
        ) : null}
      </div>

      <MomentContent post={post} onOpenMedia={onOpenMedia} />
      {originalRef && publicPostReferenceParts(originalRef) && shareIntents && onOpenOriginal && (
        <MomentOriginalLink key={originalRef} postId={post.id} reference={originalRef} resolve={shareIntents.openPublicOriginal}
          onOpen={onOpenOriginal} label={t('moments.share.openOriginal')} unavailable={t('moments.share.unavailable')} />
      )}

      <div className="moments-trust-meta">
        {isRemote ? <Globe2 size={13} /> : <ShieldCheck size={13} />}
        <span>{trustLabel}</span>
      </div>

      {visibleReactions.length > 0 ? (
        <div className="moments-reaction-summary">
          {visibleReactions.map(({ kind, emoji, summary }) => (
            <ReactionChip
              key={kind}
              emoji={emoji}
              count={Number(summary.count)}
              selected={summary.reactedByViewer}
              label={t('mobile.chat.reactWith', { reaction: emoji })}
              data-reaction-kind={kind}
              disabled={reactionBusy}
              aria-busy={reactionBusy}
              onClick={() => onReact(post.id, kind)}
            />
          ))}
        </div>
      ) : null}

      <div
        className="moments-actions"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="moments-action-group">
          <ReactionChip
            data-acceptance-id="social-reaction-open"
            onClick={() =>
              onReactionPickerOpenChange(!reactionPickerOpen)
            }
            disabled={reactionBusy}
            aria-busy={reactionBusy}
            aria-expanded={reactionPickerOpen}
            label={t('mobile.chat.addReaction')}
          />
          <button
            type="button"
            className="moments-action"
            data-acceptance-id="social-thread-open"
            data-post-id={post.id}
            onClick={() => {
              onReactionPickerOpenChange(false);
              onOpenComments(post.id);
            }}
            aria-label={t('mobile.moments.comment.title')}
          >
            <MessageCircle size={18} />
            {commentCount > 0 ? (
              <span className="moments-action-count">{commentCount}</span>
            ) : null}
          </button>
          {canShare && <button
            type="button"
            className="moments-action moments-action--share"
            data-acceptance-id="social-share-open"
            aria-label={t('moments.share.action')}
            title={t('moments.share.action')}
            onClick={() => {
              onReactionPickerOpenChange(false);
              setShareOpen(true);
            }}
          >
            <Share2 size={18} />
          </button>}
        </div>
      </div>

      {shareOpen && canShare && <MomentShareDialog postId={post.id} onClose={() => setShareOpen(false)}
        copy={{ title: t('moments.share.title'), description: t('moments.share.description'),
          cancel: t('common.action.cancel'), share: t('moments.share.action'), pending: t('moments.reaction.pending') }}
        errorLabel={error => t(error instanceof Error ? error.message : 'moments.publicFeed.retry')}
        onShare={async draftId => {
          const result = await shareIntents.publishMoment({ draftId, draftRevision: 0, draft: {
            kind: 'repost', originalPostId: post.id, text: '', audience: buildSocialAudience('PUBLIC'),
          } });
          if (result.route !== 'PUBLIC') throw new Error('moments.share.publicOnly');
          if (!result.outcome.ok) throw new Error(result.outcome.error.message);
          if (!result.outcome.data.post) throw new Error('moments.publicFeed.retry');
        }} />}

      {reactionPickerOpen ? (
        <ReactionPicker
          selectedEmojis={selectedEmojis}
          disabled={reactionBusy}
          onToggle={(emoji) => {
            const choice = MOBILE_REACTION_CHOICES.find(
              (item) => item.emoji === emoji,
            );
            if (choice) onReact(post.id, choice.kind);
          }}
        />
      ) : null}

      {reactionMutation ? (
        <span
          className={`moments-reaction-status moments-reaction-status--${
            reactionMutation.status
          }`}
          data-product-surface={
            reactionBusy
              ? 'moments.reaction-pending'
              : 'moments.reaction-rollback'
          }
          role="status"
          aria-live="polite"
        >
          {t(reactionStatusKey(reactionMutation.status))}
        </span>
      ) : null}

      {children}

      {actions === 'menu' && (onDelete || canEdit) ? (
        <MomentActionsSheet
          busy={deleteBusy}
          onClose={() => setActions(null)}
          onDelete={onDelete && (() => onDelete(post.id))}
          onEdit={canEdit ? () => setActions('edit') : undefined}
        />
      ) : null}
      {actions === 'edit' && canEdit && onEdit ? (
        <MomentTextEditor postId={post.id} text={editText}
          onSave={onEdit} onClose={() => setActions(null)} />
      ) : null}
    </article>
  );
}
