/**
 * Compatibility entry for the prototype portal manifest (`previewExport:
 * 'PluginMarket'`) and historical imports.
 *
 * The unique market implementation now lives in
 * `@peers-touch/ui-composite/plugin-market`; `MarketPane` in ./MarketSurface
 * is the prototype seed/adapter assembly. This module only re-exports thin
 * compatibility wrappers and must not contain market DOM or styles.
 */
import {
  MarketIconMark,
  MarketKindTabs,
  createPluginMarketTranslate,
} from '@peers-touch/ui-composite';
import { MarketPane } from './MarketSurface';
import type { MarketPlugin } from './bridge';
import type { KindTabId } from './catalog';

/** Legacy card icon mark; backed by the composite brand mark. */
export function IconMark({ plugin, size = 44 }: { plugin: Pick<MarketPlugin, 'mark'>; size?: number }) {
  return <MarketIconMark mark={plugin.mark} size={size} />;
}

const compatT = createPluginMarketTranslate();

/** Legacy kind tabs; backed by the composite Segmented. */
export function KindTabs({ value, onChange, className }: {
  value: KindTabId;
  onChange: (tab: KindTabId) => void;
  className?: string;
}) {
  return <MarketKindTabs value={value} onChange={onChange} className={className} t={compatT} />;
}

/**
 * Legacy bridge-driven content contract. The canonical surface is now the full
 * MarketPane; the portal preview mounts it with no props. `bridge` is accepted
 * for source compatibility but the prototype adapter owns the same mock bridge
 * data internally.
 */
export interface PluginMarketProps {
  bridge?: unknown;
  sourceId?: string;
  query?: string;
  onQueryChange?: (q: string) => void;
  tab?: KindTabId;
  onTabChange?: (tab: KindTabId) => void;
  showTabBar?: boolean;
}

export function PluginMarket(_props?: PluginMarketProps) {
  return <MarketPane />;
}

export default PluginMarket;
