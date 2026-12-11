#!/usr/bin/env node
// Build the public Product Atlas GRAPH (nodes + typed edges) used by the
// recipe explorer. Consumes the localized hierarchy from
// build-public-atlas.mjs plus authoritative gates/requirements. Public-safe,
// deterministic. Node identity is composite `kind:sourceId` because legacy
// source ids collide across kinds (the core same-name problem).
//
// Usage: node tooling/material-atlas/build-atlas-graph.mjs

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const siteData = resolve(root, 'apps/official-site/src/data');
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

const zh = readJson(resolve(siteData, 'product-atlas.zh.json'));
const en = readJson(resolve(siteData, 'product-atlas.en.json'));
const gatesDoc = readJson(resolve(root, 'tooling/acceptance/gates.yaml'));
const gates = gatesDoc.gates ?? gatesDoc;

// Journey ids referenced by requirements are executable acceptance journeys.
// Their authority is a real Gate implementation (<name>.py#method) registered in
// gates.yaml; we never invent a runner. Collect the authoritative runner stems
// once so a projected journey can be marked verified vs unresolved.
function collectRunnerStems(value, acc = new Set()) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(/([a-z0-9_]+)\.py(?:#|$)/g)) acc.add(match[1]);
  } else if (Array.isArray(value)) {
    for (const item of value) collectRunnerStems(item, acc);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectRunnerStems(item, acc);
  }
  return acc;
}
const authoritativeJourneyRunners = collectRunnerStems(gatesDoc);

// Presentation labels only; identity stays the canonical journey id.
const JOURNEY_DISPLAY = {
  computer_use_journey: { en: 'Computer Use Journey', zh: '计算机操作旅程' },
  mobile_agent_journey: { en: 'Mobile Agent Journey', zh: '移动智能体旅程' },
  mobile_turns_native: { en: 'Mobile Turns Native', zh: '移动多轮原生旅程' },
};
const unresolvedJourneys = new Set();
const projectedJourneys = new Set();

const N = (kind, id) => `${kind}:${id}`;
const nodes = new Map(); // composite key -> node
const edges = [];
const edgeSet = new Set();
const names = new Map(); // composite key -> {en,zh}
const summaries = new Map();

function remember(key, enName, zhName, enSummary, zhSummary) {
  const prev = names.get(key) ?? { en: enName || '', zh: zhName || '' };
  if (enName) prev.en = enName;
  if (zhName) prev.zh = zhName;
  names.set(key, prev);
  if (enSummary || zhSummary) summaries.set(key, { en: enSummary ?? '', zh: zhSummary ?? '' });
}
function addNode(key, kind, extra = {}) {
  if (!key) return;
  if (!nodes.has(key)) nodes.set(key, { key, id: key.split(':').slice(1).join(':'), kind, ...extra });
  else Object.assign(nodes.get(key), extra);
}
function addEdge(fk, tk, type) {
  if (!fk || !tk || fk === tk) return;
  const k = `${fk}|${type}|${tk}`;
  if (edgeSet.has(k)) return;
  edgeSet.add(k);
  edges.push({ from: fk, to: tk, type });
}
const humanize = (id) => String(id).replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

// ---- Role taxonomy (decision D-12) ---------------------------------------
// The primary classification trunk is ontological role. Every closed-set kind
// maps to exactly one of six MECE classes. Runtime boundary / business domain
// are facets (secondary partitions), never competing tree ranks.
const TAXONOMY_CLASSES = [
  { id: 'contract', order: 1, en: 'Contract & Semantics', zh: '契约与语义' },
  { id: 'structure', order: 2, en: 'Structure & Runtime', zh: '结构与运行单元' },
  { id: 'capability', order: 3, en: 'Capability & Experience', zh: '产品能力与体验' },
  { id: 'intent', order: 4, en: 'Intent & Decisions', zh: '意图与决策' },
  { id: 'verification', order: 5, en: 'Verification & Evidence', zh: '验证与证据' },
  { id: 'control', order: 6, en: 'Engineering Control', zh: '工程治理' },
];
const KIND_TO_CLASS = {
  contract: 'contract', 'api-route': 'contract', 'error-code': 'contract',
  'i18n-key': 'contract', 'event-topic': 'contract',
  app: 'structure', module: 'structure', driver: 'structure',
  'external-service': 'structure', 'config-profile': 'structure',
  domain: 'capability', capability: 'capability', feature: 'capability',
  surface: 'capability', action: 'capability',
  requirement: 'intent', journey: 'intent', decision: 'intent',
  'design-doc': 'intent', plan: 'intent',
  gate: 'verification', technique: 'verification', fixture: 'verification', test: 'verification',
  skill: 'control', registry: 'control', workflow: 'control', release: 'control',
};
const classOfKind = (kind) => KIND_TO_CLASS[kind] ?? null;

// Runtime boundary facet for the Structure class. App boundaries are explicit;
// module boundaries are derived from the accepted architecture-modules.json
// root path / crossRuntime characteristic (evidence-backed, not guessed).
const APP_RUNTIME_LAYER = {
  'app.desktop': 'client',
  'app.mobile': 'client',
  'app.official-site': 'client',
  'app.applets': 'client',
  'app.station': 'station',
};
const runtimeLayerForModule = (moduleId, moduleIndex) => {
  const meta = moduleIndex.get(moduleId);
  if (!meta) return undefined;
  const rootPath = meta.root ?? '';
  if (rootPath.includes('/platform/client/')) return 'client';
  if (rootPath.includes('/platform/station/') || rootPath.includes('/platform/runtime/')) {
    return 'station-platform';
  }
  if (rootPath.includes('/shared/')) return 'shared-contract';
  if (rootPath.includes('/engineering/')) return 'control';
  if (rootPath.includes('/domains/')) {
    return meta.characteristics?.crossRuntime ? 'cross-runtime' : 'station-app';
  }
  return undefined;
};
let moduleIndex = new Map();
try {
  const gov = readJson(resolve(root, 'docs/architecture/engineering/architecture-governance/architecture-modules.json'));
  moduleIndex = new Map((gov.modules ?? []).map((m) => [m.id, m]));
} catch {
  moduleIndex = new Map();
}

// ---- User-perceived surfaces / controls -----------------------------------
// Feature acceptance records (tooling/acceptance/features/<id>.yaml are JSON
// payloads despite the extension) carry `visible_surfaces`. Only stable,
// user-visible materials are projected publicly: selectors and named UI
// surfaces. API/SSE routes, operator readback and test-actor-only entries are
// not user-perceived materials and stay out of the public graph.
const featureDir = resolve(root, 'tooling/acceptance/features');
const featureRecords = new Map();
if (existsSync(featureDir)) {
  for (const file of readdirSync(featureDir)) {
    if (!file.endsWith('.yaml')) continue;
    try {
      const doc = JSON.parse(readFileSync(resolve(featureDir, file), 'utf8'));
      if (doc?.id) featureRecords.set(doc.id, doc);
    } catch {
      // A malformed acceptance record must never break graph generation; the
      // hierarchy data remains authoritative for every other projection.
    }
  }
}

const SURFACE_TYPE_LABEL = {
  'desktop-dom': { en: 'Desktop DOM', zh: '桌面 DOM' },
  dom: { en: 'DOM', zh: 'DOM' },
  'desktop-native': { en: 'Desktop Native', zh: '桌面原生' },
  'native-desktop': { en: 'Desktop Native', zh: '桌面原生' },
  desktop: { en: 'Desktop Surface', zh: '桌面界面' },
  'desktop-client': { en: 'Desktop Client', zh: '桌面客户端' },
  'desktop-runtime': { en: 'Desktop Runtime', zh: '桌面运行时' },
  'native-tauri': { en: 'Tauri Native', zh: 'Tauri 原生' },
  native: { en: 'Native Surface', zh: '原生界面' },
  'native-application': { en: 'Native Application', zh: '原生应用' },
  'native-macos': { en: 'macOS Native', zh: 'macOS 原生' },
  'native-linux': { en: 'Linux Native', zh: 'Linux 原生' },
  'mobile-native': { en: 'Mobile Native', zh: '移动原生' },
  'native-mobile': { en: 'Mobile Native', zh: '移动原生' },
  'native-mobile-ios': { en: 'iOS Native', zh: 'iOS 原生' },
  'native-mobile-android': { en: 'Android Native', zh: 'Android 原生' },
  mobile: { en: 'Mobile Surface', zh: '移动界面' },
  'mobile-web': { en: 'Mobile Web', zh: '移动网页' },
  'mobile-client': { en: 'Mobile Client', zh: '移动客户端' },
  web: { en: 'Web Surface', zh: '网页界面' },
  ui: { en: 'UI', zh: '界面' },
  dashboard: { en: 'Dashboard', zh: '控制台' },
  lark: { en: 'Lark Surface', zh: '飞书界面' },
};

// Interactive control semantics. Display/state regions win over the generic
// tokens (e.g. data-chat-create-group-error is an error surface, not a button).
const CONTROL_PATTERN = /(retry|resend|send|submit|confirm|cancel|close|dismiss|add-|create-|new-|delete-|remove-|edit-|save|apply|join|leave|call-|invite|mute|unmute|capture|seek|play|pause|login|logout|signin|sign-in|tab\b|button|-action|composer|input|editor|textarea|select|switch|toggle|checkbox|radio|download|upload|copy|search|filter|chip|menu|dropdown|stepper|slider|field)/i;
const DISPLAY_PATTERN = /(-error|error-|-status|status-|state|tag|badge|indicator|presence|timeline|metadata|ulid|-id\b|identity|panel|layout|surface|detail|result|results|rail|lane|list|avatar|preview|draft\b|message\b|contact\b|participant|audio|video\b|typing|reconcil|operation-|recording|invitation|selected)/i;

const slugifySelector = (selector) =>
  String(selector)
    .replace(/\[|\]|["']/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();

function isControlSelector(selector) {
  if (DISPLAY_PATTERN.test(selector) && !/(retry|button|-action|composer|input|submit|send)/i.test(selector)) {
    return false;
  }
  return CONTROL_PATTERN.test(selector);
}

/**
 * Project one feature's visible_surfaces into deduped surface/action nodes.
 * Returns the list of material keys connected to the feature.
 */
function projectFeatureSurfaces(featureId, featureKey) {
  const record = featureRecords.get(featureId);
  if (!record || !Array.isArray(record.visible_surfaces)) return [];
  const materialKeys = [];
  const seenMaterials = new Set();

  const emitMaterial = (kind, stableId, enName, zhName, selector) => {
    const key = N(kind, stableId);
    if (seenMaterials.has(key)) return;
    seenMaterials.add(key);
    addNode(key, kind, selector ? { selector } : {});
    remember(key, enName, zhName);
    addEdge(featureKey, key, kind === 'action' ? 'controls' : 'visibleOn');
    materialKeys.push(key);
  };

  for (const surface of record.visible_surfaces) {
    if (!surface || typeof surface !== 'object') continue;
    const label = SURFACE_TYPE_LABEL[surface.type] ?? { en: humanize(surface.type || 'Surface'), zh: humanize(surface.type || 'Surface') };

    if (surface.selector) {
      // A selector value may bundle several stable selectors (comma list);
      // project each independently so controls are individually reachable.
      const selectorList = String(surface.selector)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const selector of selectorList) {
        const stableId = slugifySelector(selector);
        if (!stableId || stableId.length < 3) continue;
        const control = isControlSelector(selector);
        const kind = control ? 'action' : 'surface';
        const enName = `${label.en} · ${selector}`;
        const zhName = `${label.zh} · ${selector}`;
        emitMaterial(kind, stableId, enName, zhName, selector);
      }
      continue;
    }

    const named = surface.surface || surface.name;
    if (named && (surface.type === 'ui' || surface.type === 'dashboard' || label !== SURFACE_TYPE_LABEL[surface.type])) {
      // Human-authored named UI materials (e.g. "Composer capability indicator").
      const stableId = slugifySelector(named).slice(0, 80);
      if (stableId) emitMaterial('surface', stableId, named, named, undefined);
    }
  }
  return materialKeys;
}

// ---- Apps ----
const zhApps = new Map((zh.apps ?? []).map((a) => [a.id, a]));
for (const a of en.apps ?? []) {
  const key = N('app', a.id), za = zhApps.get(a.id) ?? {};
  addNode(key, 'app', {
    releaseState: a.releaseState ?? 'active',
    platforms: a.platforms ?? [],
    runtimeLayer: APP_RUNTIME_LAYER[a.id],
  });
  remember(key, a.name, za.name ?? a.name, a.summary, za.summary ?? a.summary);
}

// ---- Domains / capabilities / features ----
const zhDomains = new Map((zh.domains ?? []).map((d) => [d.id, d]));
for (const d of en.domains ?? []) {
  const dk = N('domain', d.id), zd = zhDomains.get(d.id) ?? {};
  addNode(dk, 'domain', { releaseState: d.releaseState ?? 'active', platforms: d.platforms ?? [], counts: d.counts ?? {} });
  remember(dk, d.name, zd.name ?? d.name, d.summary, zd.summary ?? d.summary);

  const addFeature = (f, zf, parentKey, parentType) => {
    const fk = N('feature', f.id);
    addNode(fk, 'feature', { releaseState: f.releaseState ?? 'active', platforms: f.platforms ?? [], counts: f.counts ?? {} });
    remember(fk, f.name, zf?.name ?? f.name, f.summary, zf?.summary ?? f.summary);
    addEdge(parentKey, fk, parentType === 'capability' ? 'contains' : 'contains');
    for (const gid of f.gateIds ?? []) {
      const gk = N('gate', gid), g = gates[gid];
      addNode(gk, 'gate', { tier: g?.tier ?? null, runtimeCell: (g?.requiredRuntimeCells ?? [])[0] ?? null });
      remember(gk, humanize(gid), humanize(gid), g?.description ?? '', '');
      addEdge(fk, gk, 'verifiedBy');
    }
    projectFeatureSurfaces(f.id, fk);
  };

  for (const c of d.capabilities ?? []) {
    const ck = N('capability', c.id);
    const zc = (zd.capabilities ?? []).find((x) => x.id === c.id) ?? {};
    addNode(ck, 'capability', { counts: c.counts ?? {} });
    remember(ck, c.name, zc.name ?? c.name, c.summary, zc.summary ?? c.summary);
    addEdge(dk, ck, 'contains');
    for (const f of c.features ?? []) {
      const zf = (zc.features ?? []).find((x) => x.id === f.id);
      addFeature(f, zf, ck, 'capability');
    }
  }
  for (const f of d.features ?? []) {
    const zf = (zd.features ?? []).find((x) => x.id === f.id);
    addFeature(f, zf, dk, 'domain');
  }
}

// ---- Architecture modules ----
const zhModules = new Map((zh.modules ?? []).map((m) => [m.id, m]));
for (const m of en.modules ?? []) {
  const key = N('module', m.id), zm = zhModules.get(m.id) ?? {};
  addNode(key, 'module', {
    counts: m.counts ?? {},
    runtimeLayer: runtimeLayerForModule(m.id, moduleIndex),
  });
  remember(key, m.name ?? humanize(m.id), zm.name ?? m.name ?? humanize(m.id));
}

// Conservative module -> domain governance links. Every pair below is backed
// by the authoritative architecture-modules.json `root` path, module id, or a
// capability-prefix overlap that is verifiable against the public atlas
// capability ids. Ambiguous platform/engineering modules stay isolated rather
// than receiving inferred edges.
const MODULE_DOMAIN_GOVERNS = [
  ['federation-governance', 'federation'], // root domains/federation
  ['chat-group-calling', 'chat'], // root domains/chat/calling/group
  ['chat-storage-governance', 'chat'], // root domains/chat/storage-governance
  ['agent', 'agent'], // root domains/agent + module id
  ['cross-station-social', 'social'], // root domains/social/cross-station
  ['oauth-login-broker', 'oauth-login-broker'], // root domains/identity/oauth-login-broker
  ['x-config', 'x-config'], // module id equals domain id
  ['station-access-lifecycle', 'station-access'], // root platform/station/access
  ['node-connectivity', 'station-access'], // atlas station-access owns node-connectivity-* caps
  ['acceptance', 'delivery-quality'], // atlas delivery-quality owns acceptance-framework-self-consistency
];
for (const [moduleId, domainId] of MODULE_DOMAIN_GOVERNS) {
  const mk = N('module', moduleId);
  const dk = N('domain', domainId);
  if (nodes.has(mk) && nodes.has(dk)) addEdge(mk, dk, 'governs');
}

// ---- Requirements ----
const reqDir = resolve(root, 'tooling/acceptance/requirements');
for (const key of ['chat', 'agent', 'mobile', 'channel']) {
  let doc;
  try { doc = readJson(resolve(reqDir, `${key}.json`)); } catch { continue; }
  for (const r of doc.requirements ?? []) {
    const rk = N('requirement', r.id);
    // Requirement is intent (C4), not a structural part of a domain. The domain
    // is a classification facet; the graph link to delivery is verifiedBy.
    addNode(rk, 'requirement', { priority: r.priority, platforms: r.platforms ?? [], domain: key });
    remember(rk, humanize(r.id.split('.').pop()), r.title || humanize(r.id),
      (r.assertions ?? []).join(' ').slice(0, 240), r.summary ?? '');
    for (const gid of r.links?.gateIds ?? []) {
      if (gates[gid]) {
        const gk = N('gate', gid);
        addNode(gk, 'gate', {});
        remember(gk, humanize(gid), humanize(gid), gates[gid].description ?? '', '');
        addEdge(rk, gk, 'verifiedBy');
      }
    }
    for (const jid of r.links?.journeyIds ?? []) {
      const jk = N('journey', jid);
      const hasRunner = authoritativeJourneyRunners.has(jid);
      if (!hasRunner) unresolvedJourneys.add(jid);
      projectedJourneys.add(jid);
      addNode(jk, 'journey', {
        implementationStatus: hasRunner ? 'authoritative' : 'unresolved',
      });
      const display = JOURNEY_DISPLAY[jid] ?? { en: humanize(jid), zh: humanize(jid) };
      remember(
        jk,
        display.en,
        display.zh,
        hasRunner
          ? `Executable acceptance journey with a registered Gate runner (${jid}.py).`
          : 'Referenced by requirements but no authoritative Gate runner is registered.',
        hasRunner
          ? `有权威 Gate 运行器（${jid}.py）的可执行验收旅程。`
          : `被需求引用但未登记权威 Gate 运行器（${jid}.py）。`,
      );
      addEdge(rk, jk, 'verifiedBy');
    }
  }
}

// ---- Finalize ----
const outNodes = [...nodes.values()].map((n) => {
  const nm = names.get(n.key) ?? { en: n.id, zh: n.id };
  const sm = summaries.get(n.key) ?? { en: '', zh: '' };
  const out = {
    key: n.key, id: n.id, kind: n.kind,
    name: { en: nm.en || n.id, zh: nm.zh || nm.en || n.id },
    summary: { en: sm.en || '', zh: sm.zh || sm.en || '' },
  };
  const taxonomyClass = classOfKind(n.kind);
  if (taxonomyClass) out.taxonomyClass = taxonomyClass;
  for (const field of ['platforms', 'releaseState', 'counts', 'tier', 'runtimeCell', 'priority', 'selector', 'domain', 'runtimeLayer', 'implementationStatus']) {
    if (n[field] !== undefined && !(Array.isArray(n[field]) && n[field].length === 0)) out[field] = n[field];
  }
  return out;
});

const byKind = outNodes.reduce((a, n) => ((a[n.kind] = (a[n.kind] ?? 0) + 1), a), {});

// ---- Root + six role-class hubs (decision D-12) --------------------------
// The root classifies the whole product into six MECE role classes. Class
// membership is the `taxonomyClass` facet (is-a), NOT a containment edge; the
// only root edges are root -> class hubs. App/domain are no longer same-rank
// siblings of the root.
const ROOT = 'campus:peers-touch';
const rootNode = {
  key: ROOT, id: 'peers-touch', kind: 'root',
  name: { en: 'Peers-Touch', zh: 'Peers-Touch' },
  summary: {
    en: 'Decentralized federated social network. Materials are classified by role into six classes: contract, structure, capability, intent, verification and control.',
    zh: '去中心化联邦社交网络。全部物料按存在角色分为六类：契约、结构与运行单元、产品能力与体验、意图与决策、验证与证据、工程治理。',
  },
};

const classCounts = {};
for (const n of outNodes) {
  if (!n.taxonomyClass) continue;
  classCounts[n.taxonomyClass] = (classCounts[n.taxonomyClass] ?? 0) + 1;
}
const classHubs = TAXONOMY_CLASSES.map((c) => ({
  key: `taxonomyClass:${c.id}`,
  id: c.id,
  kind: 'taxonomyClass',
  classId: c.id,
  order: c.order,
  memberCount: classCounts[c.id] ?? 0,
  name: { en: c.en, zh: c.zh },
  summary: {
    en: `${classCounts[c.id] ?? 0} materials in this role class`,
    zh: `本类 ${classCounts[c.id] ?? 0} 个物料`,
  },
}));

outNodes.unshift(rootNode, ...classHubs);
byKind.root = (byKind.root ?? 0) + 1;
byKind.taxonomyClass = classHubs.length;

const nodeByKey = new Map(outNodes.map((n) => [n.key, n]));
const edgeKey = (e) => `${e.from}|${e.type}|${e.to}`;
const edgeSet2 = new Set(edges.map(edgeKey));
const addEdge2 = (from, to, type) => {
  if (!from || !to || from === to) return;
  const k = `${from}|${type}|${to}`;
  if (edgeSet2.has(k)) return;
  edgeSet2.add(k);
  edges.push({ from, to, type });
};

// Root contains exactly the six taxonomy class hubs.
for (const hub of classHubs) addEdge2(ROOT, hub.key, 'contains');

// Platform app serves a domain only when their declared platforms intersect
// (evidence-backed, not guessed).
const PLATFORM_ALIAS = { server: 'station' };
const normPlatforms = (ps) => new Set((ps ?? []).map((p) => PLATFORM_ALIAS[p] ?? p));
for (const app of outNodes.filter((n) => n.kind === 'app')) {
  const ap = normPlatforms(app.platforms);
  if (ap.size === 0) continue;
  for (const dom of outNodes.filter((n) => n.kind === 'domain')) {
    const dp = normPlatforms(dom.platforms);
    if ([...ap].some((p) => dp.has(p))) addEdge2(app.key, dom.key, 'serves');
  }
}

// Orphans = nodes with no REAL reference edge (root containment excluded).
// Per the product rule, an unreferenced material is a candidate for removal
// or missing ownership and must be visible, not silently hidden.
const realDegree = new Map();
for (const e of edges) {
  const structuralRoot = e.from === ROOT && e.type === 'contains';
  if (structuralRoot) continue;
  realDegree.set(e.from, (realDegree.get(e.from) ?? 0) + 1);
  realDegree.set(e.to, (realDegree.get(e.to) ?? 0) + 1);
}
const orphans = outNodes
  .filter((n) => n.key !== ROOT && n.kind !== 'taxonomyClass' && (realDegree.get(n.key) ?? 0) === 0)
  .map((n) => n.key)
  .sort();

const graph = {
  schemaVersion: '1.2',
  generator: 'tooling/material-atlas/build-atlas-graph.mjs',
  root: ROOT,
  taxonomyClasses: TAXONOMY_CLASSES.map(({ id, order, en, zh }) => ({ id, order, name: { en, zh } })),
  totals: {
    nodes: outNodes.length, edges: edges.length, orphans: orphans.length,
    byKind, byTaxonomyClass: classCounts,
    projectedJourneys: projectedJourneys.size,
    unresolvedJourneys: unresolvedJourneys.size,
  },
  orphans,
  unresolvedJourneys: [...unresolvedJourneys].sort(),
  nodes: outNodes,
  edges,
};

// ---- Taxonomy invariants (decision D-12) --------------------------------
// Fail the build if the role taxonomy stops being MECE or the old category
// errors (requirement as domain part, root mixed rank) return.
{
  const assert = (condition, message) => {
    if (!condition) throw new Error(`[atlas-graph] taxonomy invariant failed: ${message}`);
  };
  const classIds = new Set(TAXONOMY_CLASSES.map((c) => c.id));
  const hubs = outNodes.filter((n) => n.kind === 'taxonomyClass');
  assert(hubs.length === TAXONOMY_CLASSES.length, 'exactly six class hubs');
  for (const node of outNodes) {
    if (node.kind === 'root' || node.kind === 'taxonomyClass') continue;
    assert(classIds.has(node.taxonomyClass), `node ${node.key} has a valid role class`);
  }
  for (const c of TAXONOMY_CLASSES) {
    const hub = hubs.find((h) => h.classId === c.id);
    assert(hub && hub.memberCount === (classCounts[c.id] ?? 0), `hub count for ${c.id}`);
  }
  assert(
    !edges.some((e) => e.type === 'contains' && e.from.startsWith('domain:') && e.to.startsWith('requirement:')),
    'requirements must not be contained by domains (intent is a facet/relation)',
  );
  const rootContains = edges.filter((e) => e.from === ROOT && e.type === 'contains').map((e) => e.to).sort();
  const expectedRoot = hubs.map((h) => h.key).sort();
  assert(JSON.stringify(rootContains) === JSON.stringify(expectedRoot), 'root contains exactly the six class hubs');
}

for (const loc of ['zh', 'en']) {
  const target = resolve(siteData, `product-atlas-graph.${loc}.json`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(graph, null, 2) + '\n');
}
process.stdout.write(`[atlas-graph] nodes=${outNodes.length} edges=${edges.length}\n`);
process.stdout.write(`[atlas-graph] byKind=${JSON.stringify(byKind)}\n`);
