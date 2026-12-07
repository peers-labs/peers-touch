/**
 * AccountSection — prototype counterpart of desktop AccountTab.
 *
 * Desktop Settings IA parity: Identity → Public profile → Relationships
 * (blocked users). Authorized devices and the QR linking flow live under
 * Network › Your Station (LinkedDevices). Identity is one tile: the banner
 * has equal insets in every image state. The avatar overlaps its lower edge,
 * with its left separation ring inset from the cover's left frame.
 */
import { useState } from 'react';
import { ChevronDown, ChevronRight, Users } from 'lucide-react';
import {
  Avatar, AvatarEdit, Button, CopyButton, FilePicker, Tag,
} from '@peers-touch/ui';
import { useT } from '../../prefs';
import { SettingsRow, SettingsSection } from '../SettingsPrimitives';
import { ProfileCoverPrototype } from './ProfileCoverPrototype';
import { PublicProfilePrototype } from './PublicProfilePrototype';
import '../settings.css';

interface ProfileLink { id: string; label: string; url: string }

const INITIAL_LINKS: ProfileLink[] = [
  { id: 'link-1', label: '共享书架', url: 'https://songshelf.local/linye' },
];

const TIMEZONES = ['Asia/Shanghai', 'Asia/Tokyo', 'Europe/Berlin', 'America/Los_Angeles'];

const INITIAL_BLOCKED = [
  { id: 'bl-1', name: 'Spam Bot' },
  { id: 'bl-2', name: 'Old Contact' },
  { id: 'bl-3', name: 'Noise Account' },
];

function readImageFile(files: readonly File[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const file = files[0];
    if (!file) {
      reject(new Error('no file'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

export function AccountSection() {
  const { t } = useT();
  const [displayName, setDisplayName] = useState('林野');
  const [bio, setBio] = useState('共享书架轮值 · 小区生活圈 · 喜欢把邻居连接起来的小事');
  const [region, setRegion] = useState('上海');
  const [timezone, setTimezone] = useState('Asia/Shanghai');
  const [tags, setTags] = useState<string[]>(['书架', '种子交换']);
  const [links, setLinks] = useState<ProfileLink[]>(INITIAL_LINKS);
  const [avatar, setAvatar] = useState<string>('');
  const [blocked, setBlocked] = useState(INITIAL_BLOCKED);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const [resourceError, setResourceError] = useState('');

  const addLink = () => setLinks(list => [...list, { id: `local-${Date.now()}`, label: '', url: '' }]);

  const applyImage = (setter: (value: string) => void) => (files: readonly File[]) => {
    setResourceError('');
    void readImageFile(files).then(setter).catch(() => setResourceError(t('account.imageFailed')));
  };

  return (
    <>
      {/* Identity — retain the lower-edge overlap, with a separate left boundary. */}
      <SettingsSection title={t('account.identity')} subtitle={t('account.identitySubtitle')}>
        <div className="sk-identity" data-profile-identity>
          <ProfileCoverPrototype editLabel={t('account.bannerChange')}
            progressLabel={percent => t('account.imageUploading', { percent })}
            onError={() => setResourceError(t('account.imageFailed'))} />
          <div className="sk-identity-card">
            <div className="sk-identity-row">
              <AvatarEdit className="sk-identity-avatar" label={t('account.avatarChange')}
                action={<FilePicker iconOnly iconId="edit" accept="image/*" label={t('account.avatarChange')}
                  onFiles={applyImage(setAvatar)} />}>
                <Avatar name={displayName} source={avatar || undefined} background="#2f6a50"
                  size={80} style={{ borderRadius: 22, border: '2px solid var(--pt-white)' }} />
              </AvatarEdit>
              <div className="sk-identity-meta">
                <div className="sk-identity-names">
                  <strong>{displayName || t('account.unnamed')}</strong>
                  <Tag tone="info">@{displayName ? 'linye' : ''}</Tag>
                  <Tag>{t('account.localIdentity')}</Tag>
                </div>
                <div className="sk-identity-stats">
                  <span><strong>12</strong> {t('account.statsPosts')}</span>
                  <span><strong>86</strong> {t('account.statsFollows')}</span>
                  <span><strong>104</strong> {t('account.statsFollowers')}</span>
                  <span className="sk-identity-joined">{t('account.joined', { date: '2025-10' })}</span>
                </div>
              </div>
            </div>
            <div className="sk-identity-fields">
              <div className="sk-identity-field">
                <span>{t('account.usernamePreferred')}</span>
                <code>@linye</code>
                <CopyButton density="compact" emphasis="quiet" actionId="account.copy-username"
                  text="linye" label="" copiedLabel="" aria-label={t('account.copy')} title={t('account.copy')}
                  onCopyError={() => setResourceError(t('account.copyFailed'))} />
              </div>
              <div className="sk-identity-field">
                <span>PTID</span>
                <code>ptid:3f9a7c21:8c2e04ab</code>
                <CopyButton density="compact" emphasis="quiet" actionId="account.copy-ptid"
                  text="ptid:3f9a7c21:8c2e04ab" label="" copiedLabel="" aria-label={t('account.copy')} title={t('account.copy')}
                  onCopyError={() => setResourceError(t('account.copyFailed'))} />
              </div>
            </div>
          </div>
        </div>
        {resourceError && <p role="alert" className="sk-error-text">{resourceError}</p>}
      </SettingsSection>

      {/* Public profile */}
      <PublicProfilePrototype value={{ display_name: displayName, note: bio, region, timezone, tags, links }}
        timezoneOptions={TIMEZONES.map(value => ({ value, label: value }))}
        onFieldChange={(key, value) => {
          if (key === 'display_name') setDisplayName(value as string);
          if (key === 'note') setBio(value as string);
          if (key === 'region') setRegion(value as string);
          if (key === 'timezone') setTimezone(value as string);
          if (key === 'tags') setTags(value as string[]);
        }}
        onAddLink={addLink}
        onRemoveLink={index => setLinks(list => list.filter((_, i) => i !== index))}
        onLinkChange={(index, field, value) => setLinks(list => list.map((entry, i) =>
          i === index ? { ...entry, [field]: value } : entry))} />

      {/* Relationships */}
      <SettingsSection icon={Users} title={t('account.relationships')} subtitle={t('account.relationshipsDesc')}>
        <button type="button" className="sk-blocked-head" data-blocked-toggle
          aria-expanded={blockedOpen} onClick={() => setBlockedOpen(open => !open)}>
          <span className="sk-blocked-title">{t('account.blockedUsers')}</span>
          <span className="sk-blocked-count">{blocked.length}</span>
          {blockedOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </button>
        {blockedOpen && (
          <div className="sk-blocked-list" data-blocked-list>
            {blocked.map(person => (
              <SettingsRow key={person.id} label={person.name}>
                <Button actionId={`account.unblock-${person.id}`} emphasis="quiet" density="compact"
                  label={t('account.unblock')}
                  onActivate={() => setBlocked(list => list.filter(entry => entry.id !== person.id))} />
            </SettingsRow>
            ))}
            {blocked.length === 0 && <p className="sk-field-hint">{t('account.blockedEmpty')}</p>}
          </div>
        )}
      </SettingsSection>
    </>
  );
}
