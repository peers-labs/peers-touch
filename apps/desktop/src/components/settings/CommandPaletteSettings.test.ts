import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The Command Palette is a global overlay launcher (Cmd/Ctrl+Shift+K), so its
 * Advanced settings entry must stay a single compact explanatory row rather
 * than a near-empty header page whose only content is a heavy primary button.
 * This pins the North Star `CommandPaletteSection` contract and the localized
 * shortcut hint.
 */
const read = (file: string) =>
  readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');

const component = read('CommandPaletteSettings.tsx');
const enSettings = JSON.parse(
  read('../../../../../packages/locales/en/settings.json'),
) as Record<string, string>;
const zhSettings = JSON.parse(
  read('../../../../../packages/locales/zh-CN/settings.json'),
) as Record<string, string>;

describe('CommandPaletteSettings compact launcher row', () => {
  it('composes one SettingsRow with the hint and a quiet open action', () => {
    expect(component).toMatch(/<SettingsRow/);
    expect(component).toMatch(/settings\.commandPalette\.hint/);
    expect(component).toMatch(/emphasis="secondary"/);
    // The void SettingsPanelHeader + primary-button layout was rejected.
    expect(component).not.toMatch(/SettingsPanelHeader/);
    expect(component).not.toMatch(/emphasis="primary"/);
  });

  it('ships the shortcut hint in both locales and names the real shortcut', () => {
    expect(enSettings['settings.commandPalette.hint']).toContain('Shift + K');
    expect(zhSettings['settings.commandPalette.hint']).toContain('Shift + K');
    expect(enSettings['settings.commandPalette.title']).toBe('Command Palette');
    expect(zhSettings['settings.commandPalette.title']).toBe('命令面板');
  });
});
