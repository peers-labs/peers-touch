/**
 * @peers-touch/ui-composite/plugin-market — public entry.
 * The complete plugin market surface plus its port contract and copy port.
 */
export { PluginMarketSurface } from './PluginMarketSurface';
export { MarketStore } from './market-store';
export { AppsHome } from './market-apps-home';
export { AppRunView, resolveAppMeta } from './market-app-run';
export { AddSourceDialog, UninstallDialog } from './market-dialogs';
export { MarketIcon } from './market-icons';
export { MarketBrandMark, MarketIconMark, MarketKindTabs, KindScroller, LaunchName, ResponsiveSearch } from './market-parts';
export {
  PLUGIN_MARKET_COPY_KEYS,
  pluginMarketEnglishCopy,
  createPluginMarketTranslate,
  formatMarketCopy,
} from './plugin-market.copy';
export type { PluginMarketCopyKey } from './plugin-market.copy';
export type {
  PluginMarketSurfaceProps,
  PluginMarketModel,
  PluginMarketIntents,
  PluginMarketView,
  PluginMarketKind,
  PluginMarketTranslate,
  MarketPluginRow,
  MarketSourceOption,
  MarketSourceKind,
  MarketMark,
  MarketPermission,
  MarketNetworkInfo,
  MarketPluginDetails,
  MarketComponentKind,
  MarketAgentComponent,
  MarketAgentComposition,
  InstalledMap,
  InstalledEntry,
  MarketLauncherCard,
  MarketAppRuntimeState,
  MarketPinInput,
  MarketCatalogModel,
  MarketCatalogStatus,
  MarketSpecModel,
  PluginMarketOpenRequest,
  MarketIconName,
} from './plugin-market.types';
