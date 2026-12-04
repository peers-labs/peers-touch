import { Button, Field, Icon, IconButton, ListSection, Select, TextArea, TextField } from '@peers-touch/ui';
import './public-profile.css';

export interface PublicProfileValues {
  display_name: string;
  note: string;
  region: string;
  timezone: string;
  tags: string[];
  links: { label: string; url: string }[];
}

export interface PublicProfileLabels {
  title: string;
  subtitle: string;
  name: string;
  bio: string;
  bioPlaceholder: string;
  region: string;
  regionDescription: string;
  regionPlaceholder: string;
  timezone: string;
  timezoneDescription: string;
  timezonePlaceholder: string;
  tags: string;
  tagsDescription: string;
  tagsPlaceholder: string;
  links: string;
  addLink: string;
  linkName: string;
  linkUrl: string;
  removeLink: string;
}

export interface PublicProfileSurfaceProps {
  value: PublicProfileValues;
  labels: PublicProfileLabels;
  timezoneOptions: { label: string; value: string }[];
  onFieldChange: <K extends keyof PublicProfileValues>(key: K, value: PublicProfileValues[K]) => void;
  onLinkChange: (index: number, field: 'label' | 'url', value: string) => void;
  onAddLink: () => void;
  onRemoveLink: (index: number) => void;
}

/** One editable public profile: host owns the draft and persistence. */
export function PublicProfileSurface({
  value, labels, timezoneOptions, onFieldChange, onLinkChange, onAddLink, onRemoveLink,
}: PublicProfileSurfaceProps) {
  const knownTimezones = timezoneOptions.some(option => option.value === value.timezone)
    || !value.timezone ? timezoneOptions : [...timezoneOptions, { label: value.timezone, value: value.timezone }];
  return (
    <ListSection inset title={labels.title} description={labels.subtitle} className="ptc-public-profile">
      <div className="ptc-public-profile__form">
        <div className="ptc-public-profile__details">
          <Field label={labels.name}>
            <TextField value={value.display_name} maxLength={60} placeholder={labels.name}
              aria-label={labels.name} data-action-id="settings.account.display-name"
              onValueChange={next => onFieldChange('display_name', next)} />
          </Field>
          <Field label={labels.region} description={labels.regionDescription}>
            <TextField value={value.region} maxLength={120} placeholder={labels.regionPlaceholder}
              aria-label={labels.region} data-action-id="settings.account.region"
              onValueChange={next => onFieldChange('region', next)} />
          </Field>
          <Field label={labels.timezone} description={labels.timezoneDescription}>
            <Select<string> searchable clearable createValue={query => query}
              value={value.timezone || undefined} options={knownTimezones}
              placeholder={labels.timezonePlaceholder} aria-label={labels.timezone}
              onValueChange={next => onFieldChange('timezone', typeof next === 'string' ? next : '')} />
          </Field>
        </div>
        <Field label={labels.bio}>
          <TextArea value={value.note} rows={3} maxLength={280} characterCount
            placeholder={labels.bioPlaceholder} aria-label={labels.bio}
            data-bio-value={value.note} data-action-id="settings.account.bio"
            onValueChange={next => onFieldChange('note', next)} />
        </Field>
        <Field label={labels.tags} description={labels.tagsDescription}>
          <Select<string> multiple searchable clearable createValue={query => query}
            value={value.tags} options={value.tags.map(tag => ({ value: tag, label: tag }))}
            placeholder={labels.tagsPlaceholder} aria-label={labels.tags}
            onValueChange={next => { if (Array.isArray(next)) onFieldChange('tags', next); }} />
        </Field>
        <div className="ptc-public-profile__links">
          <div className="ptc-public-profile__links-heading">
            <h4>{labels.links}</h4>
            <Button actionId="account-add-link" emphasis="quiet" density="compact"
              leading={<Icon iconId="plus" size={13} />} label={labels.addLink} onActivate={onAddLink} />
          </div>
          {value.links.map((link, index) => (
            <div key={index} className="ptc-public-profile__link">
              <div className="ptc-public-profile__link-fields">
                <TextField value={link.label} placeholder={labels.linkName}
                  aria-label={`${labels.linkName} ${index + 1}`}
                  onValueChange={next => onLinkChange(index, 'label', next)} />
                <TextField value={link.url} placeholder={labels.linkUrl}
                  aria-label={`${labels.linkUrl} ${index + 1}`}
                  onValueChange={next => onLinkChange(index, 'url', next)} />
              </div>
              <IconButton actionId={`account-remove-link-${index}`} iconId="delete" iconSize={14}
                emphasis="quiet" density="compact" label={labels.removeLink}
                onActivate={() => onRemoveLink(index)} />
            </div>
          ))}
        </div>
      </div>
    </ListSection>
  );
}
