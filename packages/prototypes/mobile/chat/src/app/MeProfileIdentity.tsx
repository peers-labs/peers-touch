import { Avatar } from '@peers-touch/ui';
import { MobileProfileIdentity } from '@peers-touch/ui-composite';
import en from '../../../../../locales/en/common.json';
import zh from '../../../../../locales/zh-CN/common.json';
import { useT } from '../../../../shared/ui-system/prefs';
import { ME, PROFILE, type MeSettingsSample } from './model';

/** Supplies prototype data and leaves file selection to the hosting screen. */
export function MeProfileIdentity({ settings, onPickImage }: {
  settings: MeSettingsSample;
  onPickImage: (field: 'avatar' | 'header') => void;
}) {
  const { locale } = useT();
  const messages = locale === 'en' ? en : zh;
  const name = settings.displayName.trim() || ME.name;
  const joined = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${PROFILE.joined}-01T00:00:00Z`));

  return <MobileProfileIdentity
    variant="self-bleed"
    name={name}
    avatar={<Avatar name={name} source={settings.avatar || undefined} size={68} radius={18} background={ME.tone} />}
    coverSrc={settings.cover || undefined}
    handle={ME.handle}
    tag={PROFILE.localTag}
    stats={[
      { id: 'posts', label: messages['mobile.settings.stats.posts'], value: PROFILE.posts },
      { id: 'following', label: messages['mobile.settings.stats.following'], value: PROFILE.follows },
      { id: 'followers', label: messages['mobile.settings.stats.followers'], value: PROFILE.followers },
    ]}
    joinedLabel={messages['mobile.settings.profile.joined'].replace('{{date}}', joined)}
    imageEdit={{
      labels: {
        avatar: messages['mobile.settings.profile.changeAvatar'],
        header: messages['mobile.settings.profile.changeCover'],
      },
      onPick: onPickImage,
    }}
  />;
}
