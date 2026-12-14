// Market integration spec.
//
// This is the content/element contract the market implementer ships. Peers
// Host renders the FIXED chrome (back button, logo slot, search slot, About
// modal, source management) and reads these values from the installed market
// package after install — the implementer does not own the chrome layout.
// In production this payload is derived from the market's plugin.json /
// applet.manifest.json + a dedicated `market.ui` spec; the prototype imports it
// directly to stand in for that post-install read.

export interface MarketLogoSpec {
  /** Deterministic generated mark when no image asset is shipped. */
  label: string;
  hue: number;
  /** Optional image asset (relative to package) — reserved for production. */
  asset?: string;
}

export interface MarketIntegrationSpec {
  /** Must match the installed market plugin id (peers.storefront). */
  id: string;
  name: string;
  /** Compact name for the top-right logo tooltip / about. */
  shortName: string;
  version: string;
  author: string;
  tagline: string;
  description: string;
  logo: MarketLogoSpec;
  /** Copy for the Host-owned search slot. */
  searchPlaceholder: string;
  about: {
    intro: string;
    capabilities: string[];
  };
}

export const MARKET_SPEC: MarketIntegrationSpec = {
  id: 'peers.storefront',
  name: '插件市场',
  shortName: '插件市场',
  version: '0.1.0',
  author: 'Peers Touch',
  tagline: '发现并安装应用、技能与 Agent 能力',
  description:
    'Peers 插件市场是符合接入规范的一方插件：界面由市场实现者按固定槽位提供文案与元素规格，' +
    '由 Peers 宿主统一渲染外壳；所有目录与网络请求经 Host Proxy，安装与凭证由 Host 管理。',
  logo: { label: '店', hue: 152 },
  searchPlaceholder: '搜索插件名称、能力或作者',
  about: {
    intro:
      '插件市场运行在 Peers 的插件接入规范之内：合规清单、权限声明、Host 桥与可装载产物缺一不可。',
    capabilities: [
      '目录、搜索等网络请求经 Peers Host Proxy 代理，市场不直连源地址',
      '安装 / 卸载 / 打开由 Host 的 store 能力执行，市场不持有 Git 凭证',
      '品牌、返回、搜索、About、源管理等外壳由 Peers 固定渲染',
    ],
  },
};
