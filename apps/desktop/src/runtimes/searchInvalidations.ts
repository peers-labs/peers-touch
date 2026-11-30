// Trusted host composition of original-owner invalidation subscriptions.
import { fromJson, type JsonValue } from '@bufbuild/protobuf';
import { listen } from '@tauri-apps/api/event';
import { MessagingProjectionInvalidationSchema, MessagingProjectionKind } from '../gen/proto/domain/chat/event_pb';
import { messagingDomainRuntime } from '../messaging/runtime';
import { EVENT, eventBus } from '../kernel/events';
import { useMomentsStore } from '../store/moments';
import { usePrivateMomentsStore } from '../store/privateMoments';
import { usePrivateCommentsStore } from '../store/privateComments';
import { structuralEqual } from '../utils/structuralEqual';
import { log } from '../utils/logger';
import { matchesCurrentMomentEvent } from './momentsRuntime';

export async function subscribeSearchInvalidations(
  changed: (sourceIds: readonly string[]) => void,
): Promise<() => void> {
  const social = () => changed(['device.social', 'station.social.public']);
  const releases = [
    eventBus.subscribeMany([
      EVENT.MOMENT_CREATED, EVENT.MOMENT_DELETED, EVENT.MOMENT_REVOKED,
      EVENT.MOMENT_COMMENTED, EVENT.MOMENT_REACTED, EVENT.MOMENT_UPDATED,
    ], ({ payload }) => { if (matchesCurrentMomentEvent(payload)) social(); }),
    eventBus.subscribe(EVENT.RELATIONSHIP_CHANGED, social),
    eventBus.subscribe(EVENT.MOMENT_RESYNC_REQUESTED, social),
    useMomentsStore.subscribe((state, previous) => {
      // Passive signed-feed reads do not emit local mutation events. Observe
      // their retained content and membership, including a tombstone that
      // removes a feed ID while its old normalized Post is still retained.
      // Loading, cursors and read timestamps do not change the content.
      const postsChanged = !structuralEqual(state.postsById, previous.postsById);
      const authorsChanged = !structuralEqual(state.authorsById, previous.authorsById);
      const commentsChanged = !structuralEqual(state.comments, previous.comments);
      const homeChanged = !structuralEqual(state.feeds.home.postIds, previous.feeds.home.postIds);
      const publicChanged = !structuralEqual(state.feeds.explore.postIds, previous.feeds.explore.postIds);
      const refusalChanged = state.publicFeedReadError !== previous.publicFeedReadError;
      if (postsChanged || authorsChanged || commentsChanged
        || homeChanged || publicChanged || refusalChanged) {
        // Record changed field names only, never original content or identities.
        // This distinguishes a real content wake from projection-shape churn.
        const postFields = postsChanged ? [...new Set(Object.keys({
          ...state.postsById, ...previous.postsById,
        }).flatMap(id => {
          const current = state.postsById[id], prior = previous.postsById[id];
          if (!current || !prior) return [current ? 'added' : 'removed'];
          return (Object.keys(current) as (keyof typeof current)[])
            .filter(field => !structuralEqual(current[field], prior[field]));
        }))] : [];
        log.info('searchInvalidations', 'Original Social projection invalidated Search', {
          postFields, authorsChanged, commentsChanged, homeChanged, publicChanged, refusalChanged,
        });
        social();
      }
    }),
    usePrivateMomentsStore.subscribe((state, previous) => {
      const postsChanged = !structuralEqual(state.postsById, previous.postsById);
      const scopeChanged = !structuralEqual(state.scope, previous.scope);
      if (postsChanged || scopeChanged) {
        const postFields = postsChanged ? [...new Set(Object.keys({
          ...state.postsById, ...previous.postsById,
        }).flatMap(id => {
          const current = state.postsById[id], prior = previous.postsById[id];
          if (!current || !prior) return [current ? 'added' : 'removed'];
          return (Object.keys(current) as (keyof typeof current)[])
            .filter(field => !structuralEqual(current[field], prior[field]));
        }))] : [];
        log.info('searchInvalidations', 'Original private Moment projection invalidated Search', {
          postFields, scopeChanged,
        });
        changed(['device.social']);
      }
    }),
    usePrivateCommentsStore.subscribe((state, previous) => {
      // Bootstrap copies retained threads, and reads change loading/cursors.
      // Neither is a new original-content or authorization observation.
      // Keep this observer read-only and compare the retained content and
      // refusal state so actual removal/revocation still conceals immediately.
      const posts = new Set([
        ...Object.keys(state.threadsByPost), ...Object.keys(previous.threadsByPost),
      ]);
      if (!structuralEqual(state.scope, previous.scope)
        || [...posts].some(postId => {
          const current = state.threadsByPost[postId];
          const prior = previous.threadsByPost[postId];
          return current?.state !== prior?.state || current?.errorCode !== prior?.errorCode
            || !structuralEqual(current?.comments ?? [], prior?.comments ?? []);
        })) {
        const commentFields = [...new Set([...posts].flatMap(postId => {
          const current = state.threadsByPost[postId]?.comments ?? [];
          const prior = previous.threadsByPost[postId]?.comments ?? [];
          const byId = new Map(prior.map(comment => [comment.commentId, comment]));
          const fields: string[] = current.flatMap(comment => {
            const before = byId.get(comment.commentId);
            if (!before) return ['added'];
            return (Object.keys(comment) as (keyof typeof comment)[])
              .filter(field => !structuralEqual(comment[field], before[field]));
          });
          if (prior.some(comment => !current.some(row => row.commentId === comment.commentId))) {
            fields.push('removed');
          }
          return fields;
        }))];
        log.info('searchInvalidations', 'Original private Comment projection invalidated Search', {
          commentFields, scopeChanged: !structuralEqual(state.scope, previous.scope),
          refusalChanged: [...posts].some(postId =>
            state.threadsByPost[postId]?.state !== previous.threadsByPost[postId]?.state
            || state.threadsByPost[postId]?.errorCode !== previous.threadsByPost[postId]?.errorCode),
        });
        changed(['device.social']);
      }
    }),
  ];
  const native = await listen<JsonValue>('messaging:projection-changed', ({ payload }) => {
    try {
      const invalidation = fromJson(MessagingProjectionInvalidationSchema, payload);
      // Delivery/read receipts update Chat status, not Search content or authority.
      // The native owner classifies them after committing the original receipt.
      if (messagingDomainRuntime.matchesInvalidation(invalidation)
        && invalidation.kind !== MessagingProjectionKind.RECEIPT) {
        changed(['device.messaging']);
      }
    } catch { /* Invalid or stale original-owner events cannot invalidate a source. */ }
  }).catch(() => () => {});
  releases.push(native);
  return () => releases.forEach(release => release());
}
