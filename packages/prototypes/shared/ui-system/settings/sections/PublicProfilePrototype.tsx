import { PublicProfileSurface, type PublicProfileSurfaceProps } from '@peers-touch/ui-composite/account';
import { useT } from '../../prefs';

export function PublicProfilePrototype({
  value, timezoneOptions, onFieldChange, onLinkChange, onAddLink, onRemoveLink,
}: Omit<PublicProfileSurfaceProps, 'labels'>) {
  const { t } = useT();
  return <PublicProfileSurface value={value} timezoneOptions={timezoneOptions}
    onFieldChange={onFieldChange} onLinkChange={onLinkChange} onAddLink={onAddLink} onRemoveLink={onRemoveLink}
    labels={{
    title: t('account.publicProfile'), subtitle: t('account.publicProfileSubtitle'),
    name: t('account.displayName'), bio: t('account.bio'), bioPlaceholder: t('account.bio'),
    region: t('account.region'), regionDescription: t('account.optional'), regionPlaceholder: t('account.optional'),
    timezone: t('account.timezone'), timezoneDescription: t('account.optional'), timezonePlaceholder: t('account.optional'),
    tags: t('account.tags'), tagsDescription: t('account.tagsDesc'), tagsPlaceholder: t('account.tagPlaceholder'),
    links: t('account.links'), addLink: t('account.addLink'), linkName: t('account.linkName'),
    linkUrl: 'https://…', removeLink: t('account.removeLink'),
  }} />;
}
