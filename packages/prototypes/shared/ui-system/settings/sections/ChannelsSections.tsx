/** Channel prototypes supply fixtures and actions to public presentation. */
import { Fragment, useState } from 'react';
import {
  AgentAvatar, BrandMark, Button, Dialog, Flex, IconButton, ListRow, Switch, Tag, Text,
} from '@peers-touch/ui';
import { LarkBindingPrototype } from './LarkBindingPrototype';
import { makeTranslate, usePrefs } from '../../prefs';
import { SettingsRow, SettingsSection } from '../SettingsPrimitives';
import '../settings.css';
export { BotsPrototype as BotsSection } from './BotsPrototype';

interface Channel { id: string; name: string; domain: string; connected: boolean; delivery: boolean; inbound: boolean;
  appId?: string; authentication?: 'app_secret' | 'client_assertion'; avatarUrl?: string }
const INITIAL_CHANNELS: Channel[] = [
  { id: 'ch-lark-1', name: '飞书 · 松绿物业', domain: 'songlutf.feishu.cn', connected: true, delivery: true, inbound: false },
];

export function LarkSection() {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [channels, setChannels] = useState<Channel[]>(INITIAL_CHANNELS);
  const [wizard, setWizard] = useState(() => new URLSearchParams(location.search).get('larkReview') === 'open');
  const [replacing, setReplacing] = useState<Channel | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const patch = (id: string, p: Partial<Channel>) =>
    setChannels(list => list.map(channel => channel.id === id ? { ...channel, ...p } : channel));
  const finishManaged = (name: string, domainHost: string, avatarUrl?: string) => {
    setChannels(list => [...list, {
      id: `local-${Date.now()}`,
      name: t('channels.nameNew', { tenant: name || t('channels.tenantFallback') }),
      domain: domainHost, avatarUrl, connected: true, delivery: true, inbound: false,
    }]);
    setWizard(false);
  };
  const openWizard = () => { setWizard(true); };
  return (
    <SettingsSection title={t('channels.title')} showHeading={false}
      extra={
        <Button actionId="channel.add-open" emphasis="secondary" density="compact"
          leading={<BrandMark brandId="lark" size={16} />} label={t('channels.add')} onActivate={openWizard} />
      }>
      {channels.map(channel => (
        <Fragment key={channel.id}>
          <ListRow data-channel-id={channel.id} iconAlign="start"
            icon={<AgentAvatar name={channel.name} source={channel.avatarUrl} size={28} />}
            label={<Flex direction="row" align="center" gap={8} className="sk-channel-title">
              <AgentAvatar name={channel.name} source={channel.avatarUrl} size={28} />
              <Text strong truncate title={channel.name}>{channel.name}</Text>
              <Tag tone={channel.connected ? 'success' : 'neutral'}>
                {channel.connected ? t('channels.connected') : t('channels.disconnected')}
              </Tag>
            </Flex>}
            description={<Text tone="muted" truncate title={channel.domain}>{channel.domain}</Text>}
            control={<Flex direction="row" align="center" gap={8}>
              <IconButton actionId={`channel.app-${channel.id}`} iconId="pencil-line" iconSize={14}
                emphasis="quiet" density="compact" label={prefs.locale === 'zh-CN' ? '更换应用认证' : 'Change app authentication'}
                onActivate={() => setReplacing(channel)} />
              <IconButton actionId={`channel.remove-${channel.id}`} iconId="delete" iconSize={14}
                emphasis="quiet" density="compact" tone="danger" label={t('common.remove')}
                onActivate={() => setRemoving(channel.id)} /></Flex>} />
          <ListRow label={t('channels.delivery')} data-channel-setting={`${channel.id}.delivery`}
            control={<Switch checked={channel.delivery} aria-label={t('channels.deliveryAria')}
              onCheckedChange={checked => patch(channel.id, { delivery: checked })} />} />
          <ListRow label={t('channels.inbound')} data-channel-setting={`${channel.id}.inbound`}
            control={<Switch checked={channel.inbound} aria-label={t('channels.inboundAria')}
              onCheckedChange={checked => patch(channel.id, { inbound: checked })} />} />
        </Fragment>
      ))}
      <SettingsRow label={t('channels.botsTitle')} description={t('channels.botsDesc')} />
      {wizard && <LarkBindingPrototype open locale={prefs.locale === 'zh-CN' ? 'zh' : 'en'} onClose={() => setWizard(false)}
        onConnected={(name, platform, _appId, _authentication, avatarUrl) => finishManaged(name, platform === 'feishu' ? 'feishu.cn' : 'larksuite.com', avatarUrl)} />}
      {replacing && <LarkBindingPrototype open locale={prefs.locale === 'zh-CN' ? 'zh' : 'en'}
        binding={{ name: replacing.name, platform: replacing.domain.includes('larksuite') ? 'lark' : 'feishu',
          appId: replacing.appId ?? 'cli_preview_existing', authentication: replacing.authentication ?? 'app_secret' }}
        onClose={() => setReplacing(null)}
        onConnected={(_name, platform, appId, authentication) => patch(replacing.id, {
          domain: platform === 'feishu' ? 'feishu.cn' : 'larksuite.com', appId, authentication,
        })} />}
      <Dialog open={!!removing} onDismiss={() => setRemoving(null)} title={t('channels.removeDialogTitle')}
        width={420} closeLabel={t('common.cancel')}
        footer={<>
          <Button actionId="channel.remove-cancel" emphasis="secondary" density="compact" label={t('common.cancel')}
            onActivate={() => setRemoving(null)} />
          <Button actionId="channel.remove-confirm" emphasis="primary" density="compact" tone="danger"
            label={t('channels.removeConfirm')} onActivate={() => {
              setChannels(list => list.filter(channel => channel.id !== removing)); setRemoving(null);
            }} />
        </>}>
        <p className="sk-field-hint">{t('channels.removeBody')}</p>
      </Dialog>
    </SettingsSection>
  );
}
