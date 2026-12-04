import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Icon, Popover, Select } from '@peers-touch/ui';
import bundledLanguages from '../../../../../packages/locales/metadata.json';
import { getAvailableLanguages, changeLanguage, type LanguageInfo } from '../../i18n';

function languageName(language: LanguageInfo): string {
  const bundled = bundledLanguages[language.code as keyof typeof bundledLanguages];
  const name = language.native_name || language.name
    || (typeof bundled === 'object' ? bundled.nativeName : undefined);
  if (name) return name;
  try {
    return new Intl.DisplayNames(language.code, { type: 'language' }).of(language.code) ?? language.code;
  } catch {
    return language.code;
  }
}

export function LanguageSwitcher({
  variant = 'menu',
  label,
}: {
  /**
   * `menu` is the compact corner popover used on login. `ghostSelect` is the
   * inline borderless settings-row control, matching the north-star settings
   * language row (Select appearance="ghost").
   */
  variant?: 'menu' | 'ghostSelect';
  label?: string;
}) {
  const { i18n, t } = useTranslation('settings');
  const [open, setOpen] = useState(false);
  const languages = getAvailableLanguages();

  if (languages.length < 2) return null;

  const current = languages.find((language) => language.code === i18n.language);
  const displayName = current ? languageName(current) : i18n.language;
  const menuLabel = label ?? t('settings.general.languageTitle');

  if (variant === 'ghostSelect') {
    return (
      <Select<string>
        appearance="ghost"
        aria-label={label ?? displayName}
        value={i18n.language}
        options={languages.map((language) => ({
          value: language.code,
          label: languageName(language),
        }))}
        onValueChange={(code) => {
          if (typeof code === 'string') void changeLanguage(code);
        }}
      />
    );
  }

  const panel = (
    <div className="desktop-language-options">
      {languages.map((language) => {
        const isActive = language.code === i18n.language;
        return (
          <Button
            key={language.code}
            actionId={`language.select.${language.code}`}
            fullWidth
            emphasis="quiet"
            density="compact"
            aria-pressed={isActive}
            onActivate={() => {
              setOpen(false);
              if (!isActive) void changeLanguage(language.code);
            }}
          >
            <span className="desktop-language-option">
              {languageName(language)}
              <span aria-hidden="true" className="desktop-language-check">
                {isActive && <Icon iconId="check" size={13} />}
              </span>
            </span>
          </Button>
        );
      })}
    </div>
  );

  return (
    <Popover placement="top" density="compact" open={open} onOpenChange={setOpen} label={menuLabel} content={panel}>
      <Button
        actionId="language.switch"
        emphasis="quiet"
        density="compact"
        aria-label={menuLabel}
        leading={<Icon iconId="globe" size={15} />}
        trailing={<Icon iconId="chevron-up" size={12} />}
      >
        {displayName}
      </Button>
    </Popover>
  );
}
