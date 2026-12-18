import { useTranslation } from 'react-i18next';
import { Button, Icon } from '@peers-touch/ui';
import { useCommandMenuStore } from '../../store/commandMenu';
import { SettingsContainer, SettingsRow } from './SettingsLayout';

/**
 * Command Palette is a global overlay launcher (Cmd/Ctrl+Shift+K), not a
 * settings surface with options. The Advanced entry therefore stays a single
 * compact card row — name, shortcut/usage hint, and an explicit open action —
 * matching the North Star `CommandPaletteSection` instead of rendering an
 * empty header page.
 */
export function CommandPaletteSettings() {
  const { t } = useTranslation('settings');
  const openMenu = useCommandMenuStore((state) => state.openMenu);

  return (
    <SettingsContainer>
      <div className="sc-settings-card" data-pt-command-palette-card>
        <SettingsRow
          label={t('settings.commandPalette.title')}
          description={t('settings.commandPalette.hint')}
        >
          <Button
            actionId="settings-command-palette-open"
            data-pt-settings-command-palette-open
            leading={<Icon iconId="command" size={14} />}
            emphasis="secondary"
            density="compact"
            label={t('settings.commandPalette.open')}
            onActivate={openMenu}
          />
        </SettingsRow>
      </div>
    </SettingsContainer>
  );
}
