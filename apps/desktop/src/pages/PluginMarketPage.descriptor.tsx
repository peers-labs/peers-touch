import { registerPage } from '../kernel/page';
import { PluginMarketPageContainer } from './PluginMarketPageContainer';

/**
 * Intrinsic Desktop plugin module (`#/plugins`). The promoted React market
 * renders inside the shell; the rail plugin entry navigates here.
 *
 * `keepAlive: 'none'` keeps the composite's internal app-run view from
 * surviving a real `applet:<id>` navigation: returning to the module remounts
 * at the apps home with fresh records.
 */
export function registerPluginMarketPage(): void {
  registerPage({
    id: 'plugins',
    title: 'Plugins',
    factory: () => <PluginMarketPageContainer />,
    preload: 'on-visit',
    keepAlive: 'none',
    runtimes: ['applets'],
  });
}
