// Typed seam between the plugin market UI and its host.
//
// In the web prototype the Desktop shell implements this port in-process
// (React props/state). In the real product the same intent surface is served
// by the Tauri/Rust `store.*` capability gateway over the applet bridge — the
// market UI never touches Git or the filesystem directly.

export interface InstalledEntry {
  version: string;
  installedAt: number;
}

export type InstalledMap = Record<string, InstalledEntry>;

export interface PluginPermission {
  id: string;
  label: string;
}

/** Runtime/network shape surfaced in the detail popover. */
export interface PluginNetworkInfo {
  /** Whether the plugin needs network at runtime (catalog fetch is always Host-only). */
  required: boolean;
  detail: string;
}

/**
 * Technical and trust information shown behind the card's info affordance.
 * The card face stays minimal (mark / name / one-line description); the
 * federated, no-install-count model puts this detail on demand.
 */
export interface PluginDetails {
  /** Longer plain-language summary. */
  summary: string;
  /** System / runtime requirements. */
  requirements: string[];
  /** What the Host does to install it (proxy fetch, verify, materialize). */
  installSteps: string[];
  network: PluginNetworkInfo;
  /** Security / trust notes in addition to the capability permissions. */
  security: string[];
}

/**
 * D-22 product category: the storefront has exactly two top-level classes.
 * Wire `plugin.json` field is `category`; skill/mcp/knowledge/workspace are
 * components of an `agent` package, not separate categories.
 */
export type PluginCategory = 'applet' | 'agent';

/** Execution-level components an Agent plugin may compose (D-22 §15). */
export type AgentComponentKind = 'skill' | 'mcp' | 'knowledge' | 'workspace';

export interface AgentComponent {
  kind: AgentComponentKind;
  id: string;
  /** Human-readable component name, e.g. "网页研究技能". */
  title: string;
  /** One-line description of what the component contributes. */
  detail: string;
  /** Optional technical tag, e.g. "stdio" / "SKILL.md" / "向量索引". */
  meta?: string;
}

export interface AgentComposition {
  /** Every component declared by the package, in presentation order. */
  components: AgentComponent[];
}

export interface MarketPlugin {
  id: string;
  name: string;
  tagline: string;
  version: string;
  author: string;
  official: boolean;
  /** D-22 top-level category (wire: plugin.json `category`). */
  category: PluginCategory;
  /** Free-text sub-group for display/search, e.g. 效率 / 技能包 / 完整 Agent. */
  group: string;
  /** Deterministic identity mark hue/short label for the generated icon. */
  mark: { label: string; hue: number };
  permissions: PluginPermission[];
  details: PluginDetails;
  /** Present only for category `agent`: the composable AI capability bundle. */
  composition?: AgentComposition;
}

/** Host-owned actions the market can invoke. The host owns install state. */
export interface MarketBridge {
  sourceName: string;
  installed: InstalledMap;
  /**
   * Fetch a source catalog THROUGH the host proxy for the given source. In
   * production this is `sdk.network.request({ service: 'market-source', path })`
   * -> Rust Gateway proxy (allowlisted, authenticated); the market UI never
   * fetches a raw URL. The prototype host returns mock data for the source.
   */
  fetchSourceCatalog: (sourceId: string) => Promise<MarketPlugin[]>;
  /** Perform the host-side install (verify/materialize/record in production). */
  install: (plugin: MarketPlugin) => Promise<void> | void;
  uninstall: (id: string) => void;
  open: (id: string) => void;
}
