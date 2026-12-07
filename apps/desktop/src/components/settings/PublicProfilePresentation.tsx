import { PublicProfileSurface, type PublicProfileSurfaceProps } from '@peers-touch/ui-composite/account';
import { useTranslation } from 'react-i18next';

export function PublicProfilePresentation({
  value, timezoneOptions, onFieldChange, onLinkChange, onAddLink, onRemoveLink,
}: Omit<PublicProfileSurfaceProps, 'labels'>) {
  const { t } = useTranslation('provider');
  return <PublicProfileSurface value={value} timezoneOptions={timezoneOptions}
    onFieldChange={onFieldChange} onLinkChange={onLinkChange} onAddLink={onAddLink} onRemoveLink={onRemoveLink}
    labels={{
    title: t('provider.account.profile.title'), subtitle: t('provider.account.profile.subtitle'),
    name: t('provider.account.identity.name'), bio: t('provider.account.profile.bio'),
    bioPlaceholder: t('provider.account.profile.bioPlaceholder'),
    region: t('provider.account.profile.region'), regionDescription: t('provider.account.profile.regionOptional'),
    regionPlaceholder: t('provider.account.profile.regionPlaceholder'),
    timezone: t('provider.account.profile.timezone'), timezoneDescription: t('provider.account.profile.timezoneOptional'),
    timezonePlaceholder: t('provider.account.profile.timezonePlaceholder'),
    tags: t('provider.account.profile.tags'), tagsDescription: t('provider.account.profile.tagsDesc'),
    tagsPlaceholder: t('provider.account.profile.tagsPlaceholder'),
    links: t('provider.account.profile.links'), addLink: t('provider.account.profile.addLink'),
    linkName: t('provider.account.profile.linkLabelPlaceholder'), linkUrl: t('provider.account.profile.linkUrlPlaceholder'),
    removeLink: t('common.action.delete', { ns: 'common' }),
  }} />;
}
