/** Data slots for the existing MomentCard; recorded reads do not invent writes. */
import { Bot, MessageCircle } from 'lucide-react';
import { ActionGroup, Avatar, Button } from '@peers-touch/ui';
import { MomentAuthor, MomentCommentRow, MomentTrustMeta } from '@peers-touch/ui-composite';
import { REACTION_BY_KIND, type ReactionKind } from './moments-data';
import type { Acquired, SocialDisplay, SocialProjection } from '../search/search-replay-social.types';

const value = <T,>(field: Acquired<T>) => field.status === 'acquired' ? field.value : undefined;
const unrecorded = { kind: 'disabled' as const, reason: '此记录未包含该操作' };
const reactionKinds: Record<number, ReactionKind> = {
  1: 'like', 2: 'love', 3: 'laugh', 4: 'wow', 5: 'celebrate', 6: 'clap', 7: 'fire',
  8: 'thanks', 9: 'sad', 10: 'angry', 11: 'thinking', 12: 'hundred', 13: 'eyes',
  14: 'strong', 15: 'check', 16: 'heartHands',
};
function avatar(display: SocialDisplay, size: number, radius: number) {
  return <Avatar name={value(display.name) ?? ''} size={size} radius={radius}
    background={value(display.tone)}
    fallback={value(display.glyph) || <Bot size={Math.floor(size / 2)} />}
    aria-hidden="true" />;
}
export function replayMomentSlots(replay: SocialProjection, commentId?: string) {
  const post = replay.post;
  const name = value(post.display.name) ?? value(replay.authors.find(author => author.actorId === post.authorId)!.name)
    ?? '作者未取得';
  const count = value(post.commentsCount);
  if (replay.commentTopology.status !== 'acquired') throw new Error('INCOMPLETE_SOCIAL_PRESENTATION');
  const topology = replay.commentTopology.value;
  const row = (id: string, depth: 0 | 1, replies?: React.ReactNode) => {
    const comment = replay.comments.find(comment => comment.id === id)!;
    const author = replay.authors.find(author => author.actorId === comment.authorId)!;
    const displayName = value(comment.display.name) ?? value(author.name) ?? '作者未取得';
    return <MomentCommentRow key={id} commentId={id}
      data-author-id={author.actorId} data-reply-to-comment-id={comment.replyToCommentId}
      data-social-likes-count={value(comment.likesCount)} data-social-liked={value(comment.isLiked)}
      data-social-replies-count={value(comment.repliesCount)} own={author.isSelf}
      depth={depth} replies={replies} highlighted={id === commentId}
      content={comment.text} avatar={avatar(comment.display, depth ? 24 : 30, depth ? 7 : 9)}
      author={<span className="sk-comment-author">{displayName}</span>}
      time={<time dateTime={value(comment.display.dateTime)}
        title={value(comment.display.timeTitle)}>{value(comment.display.time)}</time>}
      actions={<span aria-label={value(comment.likesCount) === undefined ? '评论反应未取得' : '评论反应'}>
        {comment.likesCount.status === 'unknown' ? '反应未取得' : `👍 ${comment.likesCount.value}`}
      </span>} />;
  };
  return {
    author: <MomentAuthor name={name} time={value(post.display.time)} aria-disabled="true" tabIndex={-1}
      label={`${name}：此记录未包含作者资料操作`} avatar={avatar(post.display, 48, 13)} />,
    trust: post.trust.status === 'acquired'
      ? <MomentTrustMeta segments={post.trust.value.map((label, index) => ({ id: String(index), label }))} />
      : <span data-social-trust-unknown>来源说明未取得</span>,
    actions: <ActionGroup label="已取得的动态计数">
      <span data-reaction-summary>
        {post.reactions.status === 'unknown' ? <span data-social-reactions-unknown>反应未取得</span>
          : post.reactions.value.map(reaction => <span key={reaction.kind}
            data-reaction-kind={reaction.kind} data-reaction-count={reaction.count}
            data-reaction-selected={String(reaction.reactedByViewer)}>
            {REACTION_BY_KIND.get(reactionKinds[reaction.kind])?.emoji ?? `反应 ${reaction.kind}`} {reaction.count}
          </span>)}
      </span>
      <Button actionId={`moment.comments.${post.id}`} emphasis="quiet" density="compact"
        leading={<MessageCircle size={14} />} label={count ?? '—'}
        availability={unrecorded} aria-label={count === undefined ? '评论总数未取得' : `${count} 条评论`}
        data-social-comment-count={count} />
    </ActionGroup>,
    comments: <ul className="sk-comment-list" data-social-recorded-window
      data-next-cursor={value(replay.window.nextCursor)} data-has-more={value(replay.window.hasMore)}
      data-window-state={value(replay.window.state)}>
      {topology.filter(item => item.depth === 0).map(root => {
        const replies = topology.filter(item => item.parentId === root.id).map(reply => row(reply.id, 1));
        return row(root.id, 0, replies.length ? replies : undefined);
      })}
    </ul>,
  };
}
