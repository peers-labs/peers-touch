import { useState } from 'react';
import { Button, Collapsible, Dialog, Text } from '@peers-touch/ui';
import { useT, type StringKey } from '../../prefs';
import { SettingsRow, SettingsSection } from '../SettingsPrimitives';
import type { SettingsCommand } from '../SettingsFeature';

const HELP_FUNCTIONS: { id: string; label: StringKey; hint: StringKey; command: SettingsCommand }[] = [
  { id: 'security', label: 'help.security', hint: 'help.securityHint', command: 'help-security' },
  { id: 'general', label: 'help.general', hint: 'help.generalHint', command: 'help-general' },
  { id: 'account', label: 'help.account', hint: 'help.accountHint', command: 'open-settings' },
  { id: 'federation', label: 'help.federation', hint: 'help.federationHint', command: 'help-federation' },
  { id: 'storage', label: 'help.storage', hint: 'help.storageHint', command: 'help-storage' },
  { id: 'agent.create', label: 'help.agent', hint: 'help.agentHint', command: 'create-agent' },
];
export function HelpSection({ onCommand }: { onCommand?: (command: SettingsCommand) => void }) {
  const { t } = useT();
  const [resetOpen, setResetOpen] = useState(false);
  const ua = navigator.userAgent;
  const platform = /Windows/i.test(ua) ? 'Windows' : /Macintosh|Mac OS X/i.test(ua) ? 'macOS' : /Linux|X11/i.test(ua) ? 'Linux' : navigator.platform || '—';
  const engine = /Chrome|Chromium/i.test(ua) ? 'Blink' : /Gecko\//i.test(ua) ? 'Gecko' : /AppleWebKit/i.test(ua) ? 'WebKit' : '—';
  return <>
    <SettingsSection title={t('about.title')} showHeading={false}>
      <SettingsRow label={t('about.version')}><Text>{t('help.versionPreview')}</Text></SettingsRow>
      <SettingsRow label={t('about.platform')}><Text>{platform}</Text></SettingsRow>
      <SettingsRow label={t('help.engine')}><Text>{engine}</Text></SettingsRow>
      <SettingsRow label={t('about.runtime')}><Text>{t('help.runtimePreview')}</Text></SettingsRow>
    </SettingsSection>
    <SettingsSection title={t('help.search')}>
      <Collapsible title={t('help.search')} defaultOpen>
        <SettingsRow label={t('help.search')} description={t('help.searchHint')}>
          <Button actionId="help.search" density="compact" emphasis="quiet" label={t('help.search')} onActivate={() => onCommand?.('search-messages')} />
        </SettingsRow>
        <Text tone="secondary">⌘ / Ctrl + K · ↑↓ · Enter · Esc</Text>
        {HELP_FUNCTIONS.map(item => <SettingsRow key={item.id} label={t(item.label)} description={t(item.hint)}>
          <Button actionId={`help.${item.id}`} density="compact" emphasis="quiet" label={t('common.open')} onActivate={() => onCommand?.(item.command)} />
        </SettingsRow>)}
      </Collapsible>
    </SettingsSection>
    <SettingsSection title={t('help.extensions')}>
      <SettingsRow label={t('help.extensions')} description={t('help.extensionsHint')} />
    </SettingsSection>
    <SettingsSection title={t('data.reset.title')} showHeading={false}>
      <SettingsRow label={t('data.reset.btn')} description={t('data.reset.desc')}>
        <Button actionId="help.reset-open" data-reset-onboarding density="compact" emphasis="quiet" tone="danger"
          label={t('data.reset.btn')} onActivate={() => setResetOpen(true)} />
      </SettingsRow>
    </SettingsSection>
    <Dialog open={resetOpen} width={460} title={t('data.reset.btn')} closeLabel={t('common.close')} onDismiss={() => setResetOpen(false)}
      footer={<>
        <Button actionId="reset-onboarding-cancel" emphasis="quiet" label={t('common.cancel')} onActivate={() => setResetOpen(false)} />
        <Button actionId="reset-onboarding-confirm" emphasis="primary" tone="danger" label={t('data.reset.btn')}
          availability={{ kind: 'disabled', reason: t('data.reset.unavailable') }} />
      </>}>
      <Text data-reset-confirm>{t('data.reset.confirmText')}</Text>
      <Text tone="secondary">{t('data.reset.unavailable')}</Text>
    </Dialog>
  </>;
}
