import { SettingsScrollSurface, type SettingsScrollSurfaceProps } from '@peers-touch/ui-composite/settings';

export function SettingsScrollPresentation({
  children, ref, tabIndex,
  'data-settings-content': settingsContent,
  'data-search-settings-target': searchTarget,
}: SettingsScrollSurfaceProps) {
  return <SettingsScrollSurface ref={ref} tabIndex={tabIndex}
    data-settings-content={settingsContent} data-search-settings-target={searchTarget}
    children={children} />;
}
