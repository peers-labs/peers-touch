import { useState, type ReactNode } from 'react';
import {
  Button, Checkbox, Dialog, Empty, ListRow, ListSection, NumberField,
  Select, Switch, Text, TextArea, TextField,
} from '@peers-touch/ui';
import en from '../../../../../locales/en/common.json';
import zh from '../../../../../locales/zh-CN/common.json';
import { useT } from '../../../../shared/ui-system/prefs';
import { PROFILE, type MeSettingsDetail, type MeSettingsSample } from './model';

type SettingsCopy = keyof typeof en & keyof typeof zh;
type Patch = Partial<MeSettingsSample>;
type TextFieldKey = {
  [K in keyof MeSettingsSample]: MeSettingsSample[K] extends string ? K : never
}[keyof MeSettingsSample];
type BooleanFieldKey = {
  [K in keyof MeSettingsSample]: MeSettingsSample[K] extends boolean ? K : never
}[keyof MeSettingsSample];

export const ME_SETTINGS_LABELS = {
  'account-info': 'mobile.settings.accountInfo',
  notifications: 'mobile.settings.section.notifications',
  'privacy-security': 'mobile.settings.privacySecurity',
  'blocked-users': 'mobile.settings.blockedUsers',
  'chat-settings': 'mobile.settings.chatSettings',
  'station-connection': 'mobile.settings.stationConnection',
  language: 'mobile.settings.section.language',
  about: 'mobile.settings.aboutApp',
} as const satisfies Record<string, SettingsCopy>;

export function useMeSettingsCopy() {
  const { locale } = useT();
  return locale === 'en' ? en : zh;
}

interface MeSettingsPanelProps {
  readonly detail: MeSettingsDetail;
  readonly saved: MeSettingsSample;
  readonly back: () => void;
  readonly save: (values: Patch) => void;
  readonly children: (title: string, back: () => void, content: ReactNode) => ReactNode;
}

/** Provides one selected owner draft; changes never propagate to another Settings detail. */
export function MeSettingsPanel({ detail, saved, back, save, children }: MeSettingsPanelProps) {
  const copy = useMeSettingsCopy();
  const [draft, setDraft] = useState<Patch>({});
  const [leaving, setLeaving] = useState(false);
  const model = { ...saved, ...draft };
  const dirty = Object.keys(draft).some(key => {
    const field = key as keyof MeSettingsSample;
    return draft[field] !== saved[field];
  });
  const patch = (update: Patch) => setDraft(value => ({ ...value, ...update }));
  const commit = () => {
    save(draft);
    setDraft({});
  };
  const title = copy[ME_SETTINGS_LABELS[detail]];

  const choice = (field: TextFieldKey, key: SettingsCopy, options: readonly (readonly [string, SettingsCopy])[]) => (
    <ListRow label={copy[key]} control={<Select aria-label={copy[key]} value={model[field]}
      options={options.map(([value, name]) => ({ value, label: copy[name] }))}
      onValueChange={value => {
        if (typeof value === 'string') patch({ [field]: value });
      }} />} />
  );
  const toggle = (field: BooleanFieldKey, key: SettingsCopy, kind: 'checkbox' | 'switch' = 'switch') => {
    const Control = kind === 'checkbox' ? Checkbox : Switch;
    return <ListRow label={copy[key]} control={<Control aria-label={copy[key]} checked={model[field]}
      onCheckedChange={value => patch({ [field]: value === true })} />} />;
  };

  return children(title, dirty ? () => setLeaving(true) : back, <>
    {dirty && (
      <ListSection inset className="ma-settings" title={copy['mobile.settings.dirty.unsavedChanges']}
        actions={<><Button
          actionId="me.settings.discard" label={copy['mobile.settings.dirty.discardChanges']}
          emphasis="quiet" onActivate={() => setDraft({})} /><Button
          actionId="me.settings.save" label={copy['mobile.settings.dirty.saveChanges']}
          emphasis="primary" onActivate={commit} /></>} />
    )}
    {detail === 'account-info' && (
      <ListSection inset className="ma-settings" title={copy['mobile.settings.section.profile']}>
        <ListRow label={copy['mobile.settings.profile.userId']} control={<Text>{PROFILE.ptid}</Text>} />
        {([
          ['displayName', 'mobile.settings.profile.displayName'],
          ['bio', 'mobile.settings.profile.bio'],
          ['avatar', 'mobile.settings.profile.avatarUrl'],
          ['cover', 'mobile.settings.profile.headerUrl'],
          ['region', 'mobile.settings.profile.region'],
          ['timezone', 'mobile.settings.profile.timezone'],
        ] as const).map(([field, key]) => (
          <ListRow key={field} layout="stacked" label={copy[key]} control={field === 'bio'
            ? <TextArea aria-label={copy[key]} value={model[field]} onValueChange={value => patch({ [field]: value })} />
            : <TextField aria-label={copy[key]} value={model[field]} onValueChange={value => patch({ [field]: value })}
                inputMode={field === 'avatar' || field === 'cover' ? 'url' : undefined} />} />
        ))}
      </ListSection>
    )}
    {detail === 'notifications' && (
      <ListSection inset className="ma-settings" title={title}>
        {toggle('notify', 'mobile.settings.notifications.enabled', 'checkbox')}
        {toggle('push', 'mobile.settings.notifications.push', 'checkbox')}
        {toggle('sound', 'mobile.settings.notifications.sound', 'checkbox')}
      </ListSection>
    )}
    {detail === 'privacy-security' && (
      <>
        <ListSection inset className="ma-settings" title={copy['mobile.settings.section.privacy']}>
          {choice('discoverability', 'mobile.settings.privacy.discoverability', [
            ['hidden', 'mobile.settings.privacy.discoverability.hidden'],
            ['by_handle', 'mobile.settings.privacy.discoverability.byHandle'],
            ['indexed', 'mobile.settings.privacy.discoverability.indexed'],
          ])}
          {choice('visibility', 'mobile.settings.privacy.defaultVisibility', [
            ['public', 'mobile.settings.privacy.visibility.public'],
            ['unlisted', 'mobile.settings.privacy.visibility.unlisted'],
            ['followers', 'mobile.settings.privacy.visibility.followers'],
            ['private', 'mobile.settings.privacy.visibility.private'],
          ])}
          {toggle('approveFollowers', 'mobile.settings.privacy.manuallyApprovesFollowers')}
          {choice('messagePermission', 'mobile.settings.privacy.messagePermission', [
            ['everyone', 'mobile.settings.privacy.message.everyone'],
            ['friends', 'mobile.settings.privacy.message.friends'],
            ['none', 'mobile.settings.privacy.message.none'],
          ])}
          <ListRow label={copy['mobile.settings.privacy.autoExpire']} control={<NumberField
            aria-label={copy['mobile.settings.privacy.autoExpire']} value={model.autoExpireDays}
            precision={0} onValueChange={value => { if (typeof value === 'number') patch({ autoExpireDays: value }); }} />} />
        </ListSection>
        <ListSection inset className="ma-settings" title={copy['mobile.settings.section.permissions']}
          description={copy['mobile.settings.permissions.hint']}>
          {([
            'mobile.settings.permissions.camera', 'mobile.settings.permissions.microphone', 'mobile.settings.permissions.location',
          ] as const).map(key => (
            <ListRow key={key} label={copy[key]} control={<Text>{copy['mobile.settings.permissions.status.notDetermined']}</Text>} />
          ))}
        </ListSection>
      </>
    )}
    {detail === 'blocked-users' && (
      <ListSection inset className="ma-settings"><Empty description={copy['mobile.settings.noBlockedUsers']} /></ListSection>
    )}
    {detail === 'chat-settings' && (
      <>
        <ListSection inset className="ma-settings" title={copy['mobile.settings.section.devicePrefs']}>
          {choice('theme', 'mobile.settings.device.theme', [
            ['system', 'mobile.settings.device.theme.system'], ['light', 'mobile.settings.device.theme.light'],
          ])}
          {choice('fontSize', 'mobile.settings.device.fontSize', [
            ['small', 'mobile.settings.device.fontSize.small'], ['medium', 'mobile.settings.device.fontSize.medium'],
            ['large', 'mobile.settings.device.fontSize.large'],
          ])}
          {toggle('compactMode', 'mobile.settings.device.compactMode')}
          <ListRow label={copy['mobile.settings.device.mediaAutoDownload']}
            control={<Text tone="secondary">{copy['mobile.launch.unavailable']}</Text>} />
        </ListSection>
        <MeStoragePanel value={saved.retention} onChange={retention => save({ retention })} />
      </>
    )}
    <Dialog open={leaving} title={copy['mobile.settings.exit.title']} description={copy['mobile.settings.exit.body']}
      onDismiss={() => setLeaving(false)}
      footer={<>
        <Button emphasis="quiet" actionId="me.settings.exit.stay" label={copy['mobile.settings.exit.stay']} onActivate={() => setLeaving(false)} />
        <Button emphasis="secondary" tone="danger" actionId="me.settings.exit.discard" label={copy['mobile.settings.exit.discard']} onActivate={back} />
        <Button emphasis="primary" actionId="me.settings.exit.save" label={copy['mobile.settings.exit.save']} onActivate={() => { commit(); back(); }} />
      </>} />
  </>);
}

function MeStoragePanel({ value, onChange }: { readonly value: string; readonly onChange: (value: string) => void }) {
  const copy = useMeSettingsCopy();
  const [clearOpen, setClearOpen] = useState(false);
  const [cleared, setCleared] = useState(false);
  return (
    <ListSection inset className="ma-settings" title={copy['mobile.settings.section.storage']}>
      <ListRow label={copy['mobile.settings.storage.total']} description={copy['mobile.settings.storage.empty']} />
      <ListRow label={copy['mobile.settings.storage.retentionTitle']} control={<Select
        aria-label={copy['mobile.settings.storage.retentionTitle']} value={value}
        options={[
          { value: 'forever', label: copy['mobile.settings.storage.retentionForever'] },
          { value: '365', label: copy['mobile.settings.storage.retentionYear'] },
          { value: '90', label: copy['mobile.settings.storage.retention90Days'] },
          { value: '30', label: copy['mobile.settings.storage.retention30Days'] },
        ]} onValueChange={next => {
          if (typeof next === 'string' && next !== value) onChange(next);
        }} />} />
      <ListRow label={copy['mobile.settings.storage.clearChatCacheTitle']}
        description={copy['mobile.settings.storage.clearChatCacheDescription']} control={<Button emphasis="secondary"
          actionId="me.settings.cache.clear" label={copy['mobile.settings.storage.clearChatCacheAction']}
          onActivate={() => setClearOpen(true)} />} />
      {cleared && <Text role="status">{copy['mobile.settings.storage.clearChatCacheReleased'].replace('{{bytes}}', '0 B')}</Text>}
      <Dialog open={clearOpen} onDismiss={() => setClearOpen(false)}
        title={copy['mobile.settings.storage.clearChatCacheTitle']}
        description={copy['mobile.settings.storage.clearChatCacheConfirm']}
        footer={<>
          <Button actionId="me.settings.storage.cancel" emphasis="quiet" label={copy['common.action.cancel']} onActivate={() => setClearOpen(false)} />
          <Button actionId="me.settings.storage.confirm" tone="danger" emphasis="primary"
            label={copy['mobile.settings.storage.clearChatCacheConfirmAction']}
            onActivate={() => {
              setCleared(true);
              setClearOpen(false);
            }} />
        </>} />
    </ListSection>
  );
}
