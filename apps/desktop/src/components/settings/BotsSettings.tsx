import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { BotsSurface, type BotRegistryItem } from '@peers-touch/ui-composite/bots';
import { useSocialChatStore } from '../../store/socialChat';
import { canonicalProfileAvatar } from '../../store/socialProfileProjection';
import { UserSquareAvatar } from '../common/UserSquareAvatar';
import { useBotsSettings } from './useBotsSettings';

function BotAvatar({ bot }: { bot: BotRegistryItem }) {
  const profile = useSocialChatStore(s => s.peerProfiles[bot.botPtid] ?? null);
  const loadPeerProfile = useSocialChatStore(s => s.loadPeerProfile);
  useEffect(() => { void loadPeerProfile(bot.botPtid); }, [bot.botPtid, loadPeerProfile]);
  return <UserSquareAvatar
    remoteUrl={profile ? canonicalProfileAvatar(profile) || undefined : undefined}
    actorPtid={bot.botPtid} name={bot.name} size={36} />;
}

export function BotsSettings() {
  const { i18n } = useTranslation('settings');
  const host = useBotsSettings();
  return <BotsSurface model={host.model} intents={host.intents}
    locale={i18n.language.startsWith('zh') ? 'zh' : 'en'}
    renderAvatar={bot => <BotAvatar bot={bot} />}
    draftAvatar={<UserSquareAvatar name={host.model.name || 'Bot'} size={64}
      avatarLocalPath={host.avatarPath || undefined} />} />;
}
