import { useState } from 'react';
import { SettingsContainer } from './SettingsLayout';
import { ExtensionsInstalledPanel } from './ExtensionsInstalledPanel';
import { PluginSourcesSection } from './PluginSourcesSection';
import { PluginEntrySection } from './PluginEntrySection';
import { usePageContext } from '../../kernel/usePageContext';
import { PLUGIN_MARKET_ROUTE } from '../plugin-market/pluginMarketProjection';

/**
 * Prototype-aligned Extensions surface (rev50): entry switch + default store,
 * plugin sources, and the grouped installed-inventory browser.
 *
 * The raw `ep.command` / `ep.settings.section` / `ep.ui.surface` registry
 * projection is a developer diagnostic and lives under Advanced → Extension
 * point diagnostics (`ExtensionPointDiagnostics`), not on this user surface.
 */
export function ExtensionsSettingsTab() {
  const { navigation } = usePageContext();
  // The installed panel bumps the source section's refresh key after mutations.
  const [pluginTick, setPluginTick] = useState(0);
  const notifyPluginsChanged = () => {
    // The shell rail subscribes to this to refresh install/enable state.
    try {
      window.dispatchEvent(new Event('pt:plugins-changed'));
    } catch {
      // Non-browser/test environments have no window event target.
    }
  };

  return (
    <SettingsContainer tier="narrow">
      <PluginEntrySection />
      <PluginSourcesSection
        onOpenMarket={() => navigation.navigateTo(PLUGIN_MARKET_ROUTE)}
        refreshKey={pluginTick}
      />
      <ExtensionsInstalledPanel onMutated={() => {
        setPluginTick((tick) => tick + 1);
        notifyPluginsChanged();
      }} />
    </SettingsContainer>
  );
}
