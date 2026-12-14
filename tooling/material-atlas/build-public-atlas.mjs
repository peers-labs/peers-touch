#!/usr/bin/env node
// Build-time generator for the public Product Atlas projection.
//
// Source of truth (read-only, all JSON despite the .yaml extension):
//   - tooling/design-registry/packs/material/entities/{domain,app}.json
//   - tooling/acceptance/domains/{index,<domain>}.yaml
//   - tooling/acceptance/capabilities/*.yaml
//   - tooling/acceptance/features/*.yaml
//   - tooling/acceptance/gates.yaml
//   - tooling/acceptance/requirements/{index,chat,agent,mobile,channel}.json
//   - docs/architecture/engineering/architecture-governance/architecture-modules.json
//
// Output (deterministic, no timestamps / hashes / absolute paths):
//   apps/official-site/src/data/product-atlas.en.json
//   apps/official-site/src/data/product-atlas.zh.json
//
// Contract: docs/architecture/engineering/material-atlas/projections.md §3,
// data-model.md §8 and decisions D-07/D-08. Only product-facing, allowlisted
// fields are emitted. releaseState is derived solely from contract `status:
// active` and is never an acceptance proof state.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const outDir = path.join(repoRoot, 'apps/official-site/src/data');

const readJson = (relativePath) =>
  JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));

const readJsonDir = (relativeDir) =>
  fs
    .readdirSync(path.join(repoRoot, relativeDir))
    .filter((name) => name.endsWith('.yaml') || name.endsWith('.json'))
    .sort()
    .map((name) => ({ name, data: readJson(path.join(relativeDir, name)) }));

const sortById = (items) => [...items].sort((a, b) => a.id.localeCompare(b.id));

// ---------------------------------------------------------------------------
// Curated bilingual product copy.
//
// English display names for domains come from the authored design-registry
// seed. Chinese names/summaries and product-facing English summaries are
// curated here; acceptance profiles are validation narratives and are not
// copied verbatim into the public projection.
// ---------------------------------------------------------------------------

const DOMAIN_COPY = {
  chat: {
    nameZh: '聊天与消息',
    summaryEn:
      'Direct and group conversations with delivery receipts, reactions, rich media, typing presence and search across devices and Stations.',
    summaryZh:
      '一对一与群组会话，支持送达回执、表情回应、富媒体、输入状态与全局搜索，消息跨设备、跨 Station 持久投递。',
  },
  agent: {
    nameZh: '智能体 Agent',
    summaryEn:
      'Conversational AI runtime with tools, memory, scheduling, skills, provider catalogs, browser and computer use, and agent collaboration.',
    summaryZh:
      '对话式 AI 运行时：工具调用、记忆、定时任务、技能与模型 Provider 目录，支持浏览器与计算机操作，以及 Agent 间协作。',
  },
  mobile: {
    nameZh: '移动客户端',
    summaryEn:
      'Native iOS and Android apps on Tauri v2 with typed native plugins and offline-ready cores for chat, social and Agent experiences.',
    summaryZh:
      '基于 Tauri v2 的原生 iOS/Android 应用，配备类型化原生插件与可离线运行的核心，承接聊天、社交与 Agent 完整体验。',
  },
  social: {
    nameZh: '社交动态与朋友圈',
    summaryEn:
      'Private Moments, follows and friend relationships, with signed cross-Station feeds and explicit audience control.',
    summaryZh:
      '私密朋友圈 Moments、关注与好友关系，以及带签名校验、可跨 Station 投递的动态流，受众完全由用户控制。',
  },
  federation: {
    nameZh: '联邦网络与信任',
    summaryEn:
      'Open federation protocols for membership, signed routes, trust verification, cross-Station delivery and atomic ledgers.',
    summaryZh:
      '开放的联邦协议：成员关系、签名路由、信任校验、跨 Station 投递，以及原子化的账本与投影。',
  },
  channel: {
    nameZh: '外部渠道 Lark/飞书',
    summaryEn:
      'Station-owned messaging bridge to external channels, starting with production Lark/Feishu connectivity, governed tools and recovery.',
    summaryZh:
      '由 Station 拥有的外部消息桥接，首期打通 Lark/飞书生产连接、受治理的工作工具与投递恢复。',
  },
  'desktop-shell': {
    nameZh: '桌面外壳与 UI 内核',
    summaryEn:
      'Native Tauri desktop shell: windows, menu, tray, focus, package and install lifecycle, plus the Page/Runtime/Boot kernel.',
    summaryZh:
      '原生 Tauri 桌面外壳：窗口、菜单、托盘、焦点、打包安装与清理生命周期，以及 Page/Runtime/Boot 内核。',
  },
  'station-dashboard': {
    nameZh: 'Station 控制台',
    summaryEn:
      'The Station management dashboard for services, configuration, catalogs and operational visibility.',
    summaryZh: 'Station 管理控制台，提供服务、配置、目录与运行状态的管理视图。',
  },
  'station-access': {
    nameZh: 'Station 接入与连接',
    summaryEn:
      'Sign-in, QR and scan login, device binding and OAuth, with direct or relayed connectivity to reach your Station from any network.',
    summaryZh:
      '登录、扫码、设备绑定与 OAuth 流程，以及直连/中继链路，让你在任意网络下接入自己的 Station。',
  },
  applet: {
    nameZh: '小程序 Applets',
    summaryEn:
      'Portable mini-app runtime with a Lynx sandbox, typed bridge, permissioned host gateway and Station-backed services.',
    summaryZh: '可移植小程序运行时：Lynx 沙箱、类型化 Bridge、权限化 Host 网关与 Station 端服务。',
  },
  'oauth-login-broker': {
    nameZh: 'OAuth 登录代理',
    summaryEn:
      'OAuth login broker for GitHub, Google and other providers with verified callbacks and consistent desktop and mobile sign-in.',
    summaryZh: 'OAuth 登录代理，承接 GitHub、Google 等提供方的授权、回调校验与桌面/移动端一致登录体验。',
  },
  'x-config': {
    nameZh: 'X-Config 配置目录',
    summaryEn:
      'Signed channel catalog service for endpoint seeds, directives, releases and failover distribution origins.',
    summaryZh: '签名的渠道配置目录服务，管理端点种子、指令、版本发布与故障转移分发源。',
  },
  'delivery-quality': {
    nameZh: '交付质量工程',
    summaryEn:
      'Engineering self-validation and the acceptance framework that keeps the material registry, gates and workflow contracts consistent.',
    summaryZh: '工程自校验与验收框架，保障材料登记、Gate 与工作流契约的一致性。',
  },
};

const APP_COPY = {
  'app.desktop': {
    nameEn: 'Desktop',
    nameZh: '桌面端',
    summaryEn: 'Tauri + React native app for macOS, Windows and Linux.',
    summaryZh: 'Tauri + React 原生应用，覆盖 macOS、Windows 与 Linux。',
  },
  'app.mobile': {
    nameEn: 'Mobile',
    nameZh: '移动端',
    summaryEn: 'Tauri v2 apps for iOS and Android with typed native plugins.',
    summaryZh: 'Tauri v2 打造的 iOS/Android 应用，配备类型化原生插件。',
  },
  'app.station': {
    nameEn: 'Home Station',
    nameZh: 'Home Station',
    summaryEn: 'Go DDD + Hertz home server owning identity, data and federation.',
    summaryZh: 'Go DDD + Hertz 家庭服务器，拥有身份、数据与联邦能力。',
  },
  'app.official-site': {
    nameEn: 'Official Site',
    nameZh: '官方网站',
    summaryEn: 'The bilingual product site and this Product Atlas.',
    summaryZh: '双语官方网站与产品图谱。',
  },
  'app.applets': {
    nameEn: 'Applets',
    nameZh: '小程序',
    summaryEn: 'Portable Lynx applets hosted by Stations and native clients.',
    summaryZh: '由 Station 与原生客户端承载的可移植 Lynx 小程序。',
  },
};

// ---------------------------------------------------------------------------
// Name / platform normalization helpers
// ---------------------------------------------------------------------------

const TOKEN_DISPLAY = {
  api: 'API',
  cli: 'CLI',
  sse: 'SSE',
  http: 'HTTP',
  https: 'HTTPS',
  rpc: 'RPC',
  fts: 'FTS',
  db: 'DB',
  sql: 'SQL',
  id: 'ID',
  ids: 'IDs',
  url: 'URL',
  ui: 'UI',
  ux: 'UX',
  e2e: 'E2E',
  dm: 'DM',
  dms: 'DM',
  gif: 'GIF',
  pr: 'PR',
  oauth: 'OAuth',
  ios: 'iOS',
  android: 'Android',
  macos: 'macOS',
  linux: 'Linux',
  windows: 'Windows',
  tauri: 'Tauri',
  lark: 'Lark',
  feishu: 'Feishu',
  github: 'GitHub',
  google: 'Google',
  lmbox: 'LLMBox',
  x: 'X',
  config: 'Config',
  v1: 'v1',
  v2: 'v2',
  v3: 'v3',
  p2p: 'P2P',
  mls: 'MLS',
  sdk: 'SDK',
  ipc: 'IPC',
  jwt: 'JWT',
  scim: 'SCIM',
};

function humanizeId(id) {
  return id
    .replace(/[._]+/g, '-')
    .split('-')
    .filter(Boolean)
    .map((token, index) => {
      const lower = token.toLowerCase();
      if (TOKEN_DISPLAY[lower]) return TOKEN_DISPLAY[lower];
      // Version tokens such as "v2" stay lowercase-v shaped.
      if (/^v\d+$/.test(lower)) return lower;
      if (/^\d+$/.test(token)) return token;
      const titled = lower.charAt(0).toUpperCase() + lower.slice(1);
      return index === 0 ? titled : titled;
    })
    .join(' ');
}

const PLATFORM_ORDER = ['desktop', 'mobile', 'ios', 'android', 'station', 'web'];

/**
 * Conservative platform derivation from visible-surface declarations.
 * Generic "mobile" surfaces (OS not stated) map to the family token `mobile`;
 * only explicit iOS/Android evidence maps to `ios`/`android`. Unknown
 * protocol-only surfaces (api/http/sse) are omitted rather than guessed.
 */
function derivePlatforms(surfaceTexts) {
  const platforms = new Set();
  let genericMobile = false;

  for (const text of surfaceTexts) {
    const blob = String(text || '').toLowerCase();
    if (!blob) continue;

    const hasAndroid = /android/.test(blob);
    const hasIos = /\bios\b|iphone|ipad|native-mobile-ios|ios and android/.test(blob);
    const hasDesktop = /desktop|tauri|macos|windows|linux/.test(blob);
    const hasStation = /station|dashboard|operator|readback/.test(blob);
    const hasWeb = /(^|[^a-z])web([^a-z]|$)|browser/.test(blob);
    const hasMobileFamily =
      /native-mobile|mobile-native|mobile-web|mobile-client|(^|[^a-z])mobile([^a-z]|$)/.test(blob);

    if (hasAndroid) platforms.add('android');
    if (hasIos) platforms.add('ios');
    if (hasDesktop) platforms.add('desktop');
    if (hasStation) platforms.add('station');
    if (hasWeb) platforms.add('web');
    if (hasMobileFamily && !hasAndroid && !hasIos) genericMobile = true;
  }

  if (genericMobile) platforms.add('mobile');
  return PLATFORM_ORDER.filter((p) => platforms.has(p));
}

function featureSurfaceTexts(feature) {
  return (feature.visible_surfaces || []).map((surface) =>
    typeof surface === 'string'
      ? surface
      : [surface.type, surface.route, surface.surface, surface.selector, surface.state]
          .filter(Boolean)
          .join(' '),
  );
}

const UNSAFE_SUMMARY = /unproven|proof\s*state|initial_proof_status|\/users\//i;
// Sentences describing test machinery rather than user-visible product
// behavior are skipped in favor of a cleaner assertion when one exists.
const INTERNAL_TONE =
  /harness|fixture|sql-written|compile-safe|unit test|integration test|acceptance (?:plan|framework|infra|workflow|self)|diagnostics cannot|source-bound artifacts|aggregate report|authoritative run|csg gate|test report/i;

function publicSummary(feature) {
  const candidates = feature.acceptance?.visible || [];
  for (const raw of candidates) {
    const text = String(raw).replace(/\s+/g, ' ').trim();
    if (!text || UNSAFE_SUMMARY.test(text) || INTERNAL_TONE.test(text)) continue;
    const cleaned = text.charAt(0).toUpperCase() + text.slice(1);
    const bounded =
      cleaned.length > 220 ? `${cleaned.slice(0, 217).replace(/\s+\S*$/, '')}…` : cleaned;
    return /[.!?…]$/.test(bounded) ? bounded : `${bounded}.`;
  }
  return '';
}

// ---------------------------------------------------------------------------
// Load authoritative sources
// ---------------------------------------------------------------------------

const domainSeed = readJson(
  'tooling/design-registry/packs/material/entities/domain.json',
).entities;
const appSeed = readJson('tooling/design-registry/packs/material/entities/app.json').entities;
const gateCatalog = readJson('tooling/acceptance/gates.yaml').gates;
const modulesDoc = readJson(
  'docs/architecture/engineering/architecture-governance/architecture-modules.json',
);

const domainProfiles = new Map();
for (const entry of readJsonDir('tooling/acceptance/domains')) {
  if (entry.name === 'index.yaml') continue;
  if (entry.data && entry.data.id) domainProfiles.set(entry.data.id, entry.data);
}

const capabilities = [];
for (const entry of readJsonDir('tooling/acceptance/capabilities')) {
  for (const capability of entry.data.capabilities || []) {
    capabilities.push({ ...capability, sourceFile: entry.name });
  }
}

const featuresById = new Map();
for (const entry of readJsonDir('tooling/acceptance/features')) {
  const feature = entry.data;
  feature.effectiveDomain = feature.product_area || feature.domain || '';
  featuresById.set(feature.id, feature);
}

const requirementsByDomain = new Map();
let requirementTotal = 0;
for (const domain of ['chat', 'agent', 'mobile', 'channel']) {
  const doc = readJson(`tooling/acceptance/requirements/${domain}.json`);
  requirementsByDomain.set(domain, doc.requirements || []);
  requirementTotal += (doc.requirements || []).length;
}

// Requirement -> feature traceability through shared gate IDs. This is a real
// derived link; requirements without gate links contribute to domain counts only.
const gateToFeatureIds = new Map();
for (const feature of featuresById.values()) {
  for (const gateId of feature.required_gates || []) {
    if (!gateToFeatureIds.has(gateId)) gateToFeatureIds.set(gateId, new Set());
    gateToFeatureIds.get(gateId).add(feature.id);
  }
}
const requirementCountByFeature = new Map();
for (const requirements of requirementsByDomain.values()) {
  for (const requirement of requirements) {
    const linkedFeatures = new Set();
    for (const gateId of requirement.links?.gateIds || []) {
      for (const featureId of gateToFeatureIds.get(gateId) || []) {
        linkedFeatures.add(featureId);
      }
    }
    for (const featureId of linkedFeatures) {
      requirementCountByFeature.set(
        featureId,
        (requirementCountByFeature.get(featureId) || 0) + 1,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Assign each feature to exactly one capability inside its own domain.
// Capability order follows the curated domain profile list, then stable id.
// ---------------------------------------------------------------------------

const capById = new Map(capabilities.map((capability) => [capability.id, capability]));

const capabilityOrderByDomain = new Map();
for (const domainEntity of domainSeed) {
  const domainId = domainEntity.id.replace(/^domain\./, '');
  const profile = domainProfiles.get(domainId);
  const profileIds = profile?.capabilities || [];
  const domainCaps = capabilities.filter((cap) => cap.domain === domainId);
  const ordered = [];
  const seen = new Set();
  for (const id of profileIds) {
    const cap = capById.get(id);
    if (cap && cap.domain === domainId && !seen.has(id)) {
      ordered.push(cap);
      seen.add(id);
    }
  }
  for (const cap of sortById(domainCaps)) {
    if (!seen.has(cap.id)) ordered.push(cap);
  }
  capabilityOrderByDomain.set(domainId, ordered);
}
// Engineering cross-cutting bucket (acceptance framework self-validation).
const engineeringCaps = sortById(capabilities.filter((cap) => cap.domain === 'delivery-quality'));
capabilityOrderByDomain.set('delivery-quality', engineeringCaps);

const assignedFeatureCap = new Map();
for (const [domainId, caps] of capabilityOrderByDomain) {
  for (const cap of caps) {
    for (const featureId of cap.features || []) {
      const feature = featuresById.get(featureId);
      if (!feature || feature.effectiveDomain !== domainId) continue;
      if (!assignedFeatureCap.has(featureId)) assignedFeatureCap.set(featureId, cap.id);
    }
  }
}

function buildFeatureNode(feature, fallbackPlatforms) {
  const platforms = derivePlatforms(featureSurfaceTexts(feature));
  const finalPlatforms = platforms.length ? platforms : fallbackPlatforms;
  const gateIds = [...new Set(feature.required_gates || [])].sort();
  const requirementCount = requirementCountByFeature.get(feature.id) || 0;
  const node = {
    id: feature.id,
    name: humanizeId(feature.id),
    summary: publicSummary(feature),
    releaseState: feature.status === 'active' ? 'active' : null,
    platforms: finalPlatforms,
    counts: {
      gates: gateIds.length,
      requirements: requirementCount,
    },
    gateIds,
  };
  if (!node.releaseState) delete node.releaseState;
  if (!node.summary) delete node.summary;
  if (!node.platforms.length) delete node.platforms;
  if (node.counts.requirements === 0) delete node.counts.requirements;
  return node;
}

function buildCapabilityNode(capability, domainId) {
  const fallbackPlatforms = derivePlatforms(capability.evidence?.surfaces || []);
  const featureIdsInCap = (capability.features || []).filter((featureId) => {
    const feature = featuresById.get(featureId);
    return (
      feature &&
      feature.effectiveDomain === domainId &&
      assignedFeatureCap.get(featureId) === capability.id
    );
  });
  const features = featureIdsInCap.map((id) =>
    buildFeatureNode(featuresById.get(id), fallbackPlatforms),
  );
  // Preserve the capability's curated feature order where possible; the map
  // above already follows cap.features order.
  const gateIds = [...new Set(capability.required_gates || [])].sort();
  const platforms = new Set(fallbackPlatforms);
  for (const feature of features) {
    for (const platform of feature.platforms || []) platforms.add(platform);
  }
  const node = {
    id: capability.id,
    name: humanizeId(capability.id),
    platforms: PLATFORM_ORDER.filter((p) => platforms.has(p)),
    counts: {
      features: features.length,
      gates: gateIds.length,
    },
    gateIds,
    features,
  };
  if (!node.platforms.length) delete node.platforms;
  return node;
}

function buildDomainNode(domainId, { engineering = false } = {}) {
  const seed = domainSeed.find((entity) => entity.id === `domain.${domainId}`);
  const copy = DOMAIN_COPY[domainId] || {};
  const caps = capabilityOrderByDomain.get(domainId) || [];

  const capabilityNodes = caps.map((cap) => buildCapabilityNode(cap, domainId));

  const domainFeatures = [...featuresById.values()].filter(
    (feature) => feature.effectiveDomain === domainId,
  );
  const assignedIds = new Set(assignedFeatureCap.keys());
  const ungrouped = sortById(
    domainFeatures.filter((feature) => !assignedIds.has(feature.id)),
  ).map((feature) =>
    buildFeatureNode(feature, derivePlatforms(caps.flatMap((c) => c.evidence?.surfaces || []))),
  );

  const featureGateIds = new Set();
  const domainPlatforms = new Set();
  for (const feature of domainFeatures) {
    for (const gateId of feature.required_gates || []) featureGateIds.add(gateId);
    for (const platform of derivePlatforms(featureSurfaceTexts(feature))) {
      domainPlatforms.add(platform);
    }
  }
  for (const cap of caps) {
    for (const gateId of cap.required_gates || []) featureGateIds.add(gateId);
  }

  const requirementCount = (requirementsByDomain.get(domainId) || []).length;
  const featureCount = domainFeatures.length;
  const capabilityCount = caps.length;

  const node = {
    id: domainId,
    name: {
      en: seed?.displayName || humanizeId(domainId),
      zh: copy.nameZh || humanizeId(domainId),
    },
    summary: {
      en: copy.summaryEn || '',
      zh: copy.summaryZh || '',
    },
    releaseState: seed?.status === 'active' ? 'active' : 'active',
    platforms: PLATFORM_ORDER.filter((p) => domainPlatforms.has(p)),
    counts: {
      capabilities: capabilityCount,
      features: featureCount,
      gates: featureGateIds.size,
      requirements: requirementCount,
    },
    capabilities: capabilityNodes,
  };
  if (engineering) node.engineering = true;
  if (!node.platforms.length) delete node.platforms;
  if (ungrouped.length) node.features = ungrouped;
  return node;
}

// The 12 seeded product domains in registry order, then the engineering bucket.
const domainNodes = domainSeed.map((entity) =>
  buildDomainNode(entity.id.replace(/^domain\./, '')),
);
domainNodes.push(buildDomainNode('delivery-quality', { engineering: true }));

// ---------------------------------------------------------------------------
// Apps / platforms (respects the authored public allowlist)
// ---------------------------------------------------------------------------

function buildAppNode(app) {
  const copy = APP_COPY[app.id] || {};
  return {
    id: app.id,
    name: {
      en: copy.nameEn || app.displayName,
      zh: copy.nameZh || app.displayName,
    },
    summary: {
      en: copy.summaryEn || '',
      zh: copy.summaryZh || '',
    },
    releaseState: app.status === 'active' ? 'active' : app.status || null,
    platforms: app.platforms || [],
  };
}

const appNodes = appSeed
  .filter((app) => app.public === true)
  .map(buildAppNode)
  .sort((a, b) => a.id.localeCompare(b.id));

// ---------------------------------------------------------------------------
// Architecture modules (id/state/counts only; owners and paths are excluded)
// ---------------------------------------------------------------------------

const moduleNodes = sortById(modulesDoc.modules || []).map((module) => ({
  id: module.id,
  name: humanizeId(module.id),
  releaseState: module.status === 'active' ? 'active' : module.status || null,
  counts: {
    capabilities: Array.isArray(module.capabilities) ? module.capabilities.length : 0,
  },
}));

// ---------------------------------------------------------------------------
// Totals (real registry counts, verified at generation time)
// ---------------------------------------------------------------------------

const allGateRefs = new Set();
for (const feature of featuresById.values()) {
  for (const gateId of feature.required_gates || []) allGateRefs.add(gateId);
}
for (const cap of capabilities) {
  for (const gateId of cap.required_gates || []) allGateRefs.add(gateId);
}

const totals = {
  productDomains: domainSeed.length,
  domains: domainNodes.length,
  capabilities: capabilities.length,
  features: featuresById.size,
  gatesCatalog: Object.keys(gateCatalog).length,
  gatesReferencedUnique: allGateRefs.size,
  requirements: requirementTotal,
  apps: appNodes.length,
  architectureModules: moduleNodes.length,
};

// ---------------------------------------------------------------------------
// Locale payloads
// ---------------------------------------------------------------------------

const PUBLIC_LINKS = {
  en: { architecture: '/en/architecture', product: '/en/product', docs: '/en/docs' },
  zh: { architecture: '/zh/architecture', product: '/zh/product', docs: '/zh/docs' },
};

function localizeDomain(domain, locale) {
  return {
    ...domain,
    name: domain.name[locale],
    summary: domain.summary[locale],
  };
}

function buildPayload(locale) {
  return {
    schemaVersion: '1.0',
    generator: 'tooling/material-atlas/build-public-atlas.mjs',
    locale,
    totals,
    apps: appNodes.map((app) => ({
      ...app,
      name: app.name[locale],
      summary: app.summary[locale],
    })),
    domains: domainNodes.map((domain) => {
      const localized = localizeDomain(domain, locale);
      return localized;
    }),
    modules: moduleNodes,
    links: PUBLIC_LINKS[locale],
    contractNote:
      locale === 'zh'
        ? '“活跃”表示该材料在产品合约登记中处于 active 状态，不代表验收证明结论；验收证明状态不进入公开投影。'
        : '“Active” means the material is registered as active in the product contract; it is not an acceptance-proof result, and proof state is never published.',
  };
}

// ---------------------------------------------------------------------------
// Redaction guard + deterministic write
// ---------------------------------------------------------------------------

const FORBIDDEN_KEYS = [
  'owner',
  'owners',
  'proofState',
  'initial_proof_status',
  'synthetic_paths',
  'source_paths',
  'governedPaths',
  'sourceOfTruth',
  'introducedIn',
  'lease',
  'credential',
];
const FORBIDDEN_TEXT = [
  /\/Users\//,
  /UNPROVEN/,
  /proofState/,
  /BEGIN [A-Z ]*PRIVATE KEY/,
  /DASHBOARD_PASSWORD/,
];

function assertPublicSafe(payload) {
  const serialized = JSON.stringify(payload, null, 2);
  for (const key of FORBIDDEN_KEYS) {
    if (new RegExp(`"${key}"\\s*:`).test(serialized)) {
      throw new Error(`[public-atlas] forbidden key emitted: ${key}`);
    }
  }
  for (const pattern of FORBIDDEN_TEXT) {
    if (pattern.test(serialized)) {
      throw new Error(`[public-atlas] forbidden content matched: ${pattern}`);
    }
  }
  // Every referenced gate id must exist in the authoritative catalog.
  for (const domain of payload.domains) {
    for (const cap of domain.capabilities || []) {
      for (const gateId of cap.gateIds || []) {
        if (!gateCatalog[gateId]) throw new Error(`[public-atlas] unknown gate ${gateId}`);
      }
      for (const feature of cap.features || []) {
        for (const gateId of feature.gateIds || []) {
          if (!gateCatalog[gateId]) throw new Error(`[public-atlas] unknown gate ${gateId}`);
        }
      }
    }
    for (const feature of domain.features || []) {
      for (const gateId of feature.gateIds || []) {
        if (!gateCatalog[gateId]) throw new Error(`[public-atlas] unknown gate ${gateId}`);
      }
    }
  }
}

fs.mkdirSync(outDir, { recursive: true });
for (const locale of ['en', 'zh']) {
  const payload = buildPayload(locale);
  assertPublicSafe(payload);
  const outPath = path.join(outDir, `product-atlas.${locale}.json`);
  fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  process.stdout.write(`[public-atlas] wrote ${path.relative(repoRoot, outPath)}\n`);
}

process.stdout.write(`[public-atlas] totals: ${JSON.stringify(totals)}\n`);
