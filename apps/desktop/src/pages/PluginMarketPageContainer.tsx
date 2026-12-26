import { usePageContext } from '../kernel/usePageContext';
import { PluginMarketDesktopAdapter } from '../components/plugin-market/PluginMarketDesktopAdapter';

/**
 * Intrinsic Desktop plugin module page. The rail plugin entry and the
 * `#/plugins` hash route render the promoted React market here; the standalone
 * Lynx storefront remains reachable from Settings → Extensions and from the
 * market's own installed-storefront tile.
 */
export function PluginMarketPageContainer() {
  const { navigation } = usePageContext();
  return <PluginMarketDesktopAdapter navigation={navigation} />;
}
