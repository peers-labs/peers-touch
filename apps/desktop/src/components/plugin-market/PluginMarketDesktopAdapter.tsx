import { PluginMarketSurface } from '@peers-touch/ui-composite/plugin-market';
import '@peers-touch/ui-composite/plugin-market.css';

import type { Navigation } from '../../types/navigation';
import { usePluginMarketAdapter } from './usePluginMarketAdapter';

/**
 * Desktop shell adapter for the promoted plugin-market composite.
 * Owns the real data/intent assembly; all presentation stays inside
 * `@peers-touch/ui-composite/plugin-market`.
 */
export function PluginMarketDesktopAdapter({ navigation }: { readonly navigation: Navigation }) {
  const { model, intents, t, initialView } = usePluginMarketAdapter(navigation);
  // The desktop shell owns OS window dragging; tell the shared surface to mark
  // its top bars as deep drag regions. The attribute is inert outside Tauri.
  const nativeChrome = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  return (
    <PluginMarketSurface
      model={model}
      intents={intents}
      t={t}
      initialView={initialView}
      nativeChrome={nativeChrome}
    />
  );
}
