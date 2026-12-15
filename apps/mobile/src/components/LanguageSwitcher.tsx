import { Button, Icon, Menu } from '@peers-touch/ui';

import { useMobileI18n } from '../app/mobileI18n';

export function LanguageSwitcher() {
  const { language, languages, setLanguage } = useMobileI18n();
  const current = languages.find((option) => option.code === language) ?? languages[0];

  return (
    <Menu
      className="mobile-language-menu"
      label={current.nativeName}
      placement="bottom"
      actions={languages.map((option) => ({
        id: `language-${option.code}`,
        label: (
          <span className="mobile-lang-option">
            <span className="mobile-lang-option__name">{option.nativeName}</span>
            <span className="mobile-lang-option__check" aria-hidden="true">
              {option.code === language ? <Icon iconId="check" size={16} /> : null}
            </span>
          </span>
        ),
        onActivate: () => setLanguage(option.code),
      }))}
    >
      <Button
        actionId="entry.language"
        emphasis="quiet"
        density="compact"
        leading={<Icon iconId="globe" size={15} />}
        aria-label={current.nativeName}
      >
        {current.shortName}
      </Button>
    </Menu>
  );
}
