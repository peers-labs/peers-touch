import { useTranslation } from 'react-i18next';
import { SearchKind, SearchZone, type ResultItem } from '../../gen/proto/domain/search/search_pb';
import { useSocialChatStore } from '../../store/socialChat';
import { actorDisplayName } from '../../store/socialProfileProjection';
import { renderSearchMetadata } from '@peers-touch/ui-composite';

/** Read the existing identity projection; result rows own no profile loading. */
export function SearchResultMeta({ item }: { item: ResultItem }) {
  const { t, i18n } = useTranslation('search');
  const social = item.kind === SearchKind.SOCIAL_POST || item.kind === SearchKind.SOCIAL_COMMENT;
  const displayName = useSocialChatStore(state => state.currentUserPtid === item.authorPtid
    ? state.currentUserProfile?.displayName : state.peerProfiles[item.authorPtid]?.display_name);
  const sender = useSocialChatStore(state => !social && item.authorPtid && item.resource
    ? state.getIMSenderProfile(
      state.conversations.find(row => row.conversationId === item.resource?.conversationId)?.kind === 2
        ? 'group' : 'friend',
      item.resource.conversationId, item.authorPtid,
    ).name : '');
  const owner = social
    ? actorDisplayName(displayName, t('search.unknownAuthor'))
    : item.kind === SearchKind.MESSAGE
      ? actorDisplayName(sender, t('search.unknownAuthor'))
      : [item.conversationTitle, sender].filter(Boolean).join(' · ');
  const timestamp = Number(item.createdAtUnixMs);
  const time = Number.isFinite(timestamp) && timestamp > 0
    ? new Date(timestamp).toLocaleString(i18n.language, {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    }) : '';
  const zoneKey = item.zone === SearchZone.STATION ? 'search.zone.station'
    : item.zone === SearchZone.FEDERATION ? 'search.zone.federation' : 'search.zone.device';
  // Message metadata contains one sender and time. Source coverage remains
  // in the existing Search coverage projection and original resource binding.
  const detail = item.kind === SearchKind.MESSAGE ? time
    : [time, social && t(item.kind === SearchKind.SOCIAL_COMMENT
      ? 'search.kind.socialComment' : 'search.kind.socialPost'), t(zoneKey)]
      .filter(Boolean).join(' · ');
  return <>{renderSearchMetadata([owner, detail].filter(Boolean).join('\n'))}</>;
}
