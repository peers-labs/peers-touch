import { MobileProfileIdentity } from '@peers-touch/ui-composite';
import { useMobileI18n } from '../app/mobileI18n';
import { MobileAvatar } from './MobileAvatar';
import { useAvatarAsset } from '../runtimes/avatarAssetRuntime';
import type { ProfileImageField } from '../runtimes/profileImageRuntime';

export interface ProfileIdentityStats {
  readonly posts: number | null;
  readonly following: number | null;
  readonly followers: number | null;
}

export interface ProfileIdentityHeaderProps {
  readonly actorPtid: string;
  readonly displayName: string;
  /** Federated handle or other secondary locator line. */
  readonly handle?: string;
  readonly avatar?: string;
  /** Cover artwork (PeerProfile.header). */
  readonly cover?: string;
  readonly tags?: readonly string[];
  readonly stats?: ProfileIdentityStats;
  readonly joined?: string;
  readonly online?: boolean;
  /** Self renders the pine avatar + long-press image editing; peers are read-only. */
  readonly self?: boolean;
  /**
   * Whether the cover bleeds under the status bar. True for the standalone
   * settings tab (no in-page nav bar); false inside a detail route that
   * already renders its own page header.
   */
  readonly bleed?: boolean;
  readonly editingImage?: ProfileImageField | null;
  readonly imageEditUnavailableReason?: string | undefined;
  readonly onPickImage?: (field: ProfileImageField) => void;
}

/** Connects resolved Mobile profile assets and native image actions to the shared presentation. */
export function ProfileIdentityHeader({
  actorPtid,
  displayName,
  handle,
  avatar,
  cover,
  tags,
  stats,
  joined,
  online,
  self = false,
  bleed = false,
  editingImage = null,
  imageEditUnavailableReason,
  onPickImage,
}: ProfileIdentityHeaderProps) {
  const { t, language } = useMobileI18n();
  const coverAsset = useAvatarAsset(cover ?? '');
  const joinedDate = joined ? new Date(joined) : null;
  const formattedDate = joinedDate && Number.isFinite(joinedDate.getTime())
    ? new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short' }).format(joinedDate) : '';

  return <MobileProfileIdentity
    variant={self ? (bleed ? 'self-bleed' : 'self-contained') : 'peer'}
    name={displayName}
    avatar={<MobileAvatar self={self} size={68} identityKey={actorPtid} name={displayName} src={avatar} />}
    coverSrc={coverAsset.src ?? undefined}
    hasCover={Boolean(cover?.trim())}
    tag={tags?.[0]}
    handle={handle}
    presence={typeof online === 'boolean' ? {
      online, label: t(online ? 'mobile.social.online' : 'mobile.social.offline'),
    } : undefined}
    stats={stats && (['posts', 'following', 'followers'] as const).map(id => ({
      id, label: t(`mobile.settings.stats.${id}`), value: stats[id] ?? t('mobile.launch.unavailable'),
    }))}
    joinedLabel={formattedDate ? t('mobile.settings.profile.joined', { date: formattedDate }) : undefined}
    imageEdit={onPickImage ? {
      labels: {
        avatar: t('mobile.settings.profile.changeAvatar'),
        header: t('mobile.settings.profile.changeCover'),
      },
      unavailableReason: imageEditUnavailableReason ?? (editingImage ? t('mobile.settings.profile.imageBusy') : undefined),
      onPick: onPickImage,
    } : undefined}
  />;
}
