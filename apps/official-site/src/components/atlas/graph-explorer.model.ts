/* ------------------------------------------------------------------ */
/* Product Atlas graph explorer — pure model, view builders and the    */
/* small dependency-free force layout engine.                         */
/*                                                                    */
/* Everything in this module is deterministic and side-effect free so */
/* the React island stays a thin renderer over tested graph logic.     */
/* ------------------------------------------------------------------ */

import enGraph from '../../data/product-atlas-graph.en.json';
import zhGraph from '../../data/product-atlas-graph.zh.json';
import type { Locale } from '../../i18n';

export type Kind =
  | 'root'
  | 'app'
  | 'domain'
  | 'capability'
  | 'feature'
  | 'gate'
  | 'requirement'
  | 'surface'
  | 'action'
  | 'module';

export type EdgeType =
  | 'contains'
  | 'serves'
  | 'verifiedBy'
  | 'visibleOn'
  | 'controls'
  | 'governs';

export interface LocalizedText {
  en: string;
  zh: string;
}

export interface GraphNode {
  key: string;
  id: string;
  kind: Kind;
  name: LocalizedText;
  summary?: LocalizedText;
  platforms?: string[];
  releaseState?: string;
  counts?: Record<string, number>;
  tier?: string | null;
}

export interface GraphEdge {
  from: string;
  to: string;
  type: EdgeType | string;
}

export interface GraphData {
  schemaVersion: string;
  root: string;
  totals: Record<string, number>;
  orphans: string[];
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export const GRAPHS: Record<Locale, GraphData> = {
  en: enGraph as unknown as GraphData,
  zh: zhGraph as unknown as GraphData,
};

/** Dark-canvas tuned palette, aligned with RecipeExplorer KIND_COLORS. */
export const KIND_COLORS: Record<Kind, string> = {
  root: '#eef1ff',
  app: '#b39bff',
  domain: '#8b9bff',
  capability: '#6f86ff',
  feature: '#3ddc9f',
  gate: '#f2b65c',
  requirement: '#e783b4',
  surface: '#41cfe0',
  action: '#f472ac',
  module: '#63c2e6',
};

export const ORPHAN_COLOR = '#ff7a7a';

export const EDGE_STYLE: Record<string, { color: string; dashed: boolean }> = {
  contains: { color: '#7d88c9', dashed: false },
  serves: { color: '#a78bfa', dashed: false },
  verifiedBy: { color: '#d9a35f', dashed: true },
  visibleOn: { color: '#38c6d9', dashed: false },
  controls: { color: '#f06aa0', dashed: true },
  governs: { color: '#a78bfa', dashed: true },
};

export const EDGE_TYPES: EdgeType[] = [
  'contains',
  'serves',
  'verifiedBy',
  'visibleOn',
  'controls',
  'governs',
];

/* ------------------------------------------------------------------ */
/* Text measurement / wrapping (mirrors RecipeExplorer conventions)    */
/* ------------------------------------------------------------------ */

function isCjk(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0xff00 && code <= 0xffef)
  );
}

export function textWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    width += isCjk(code) ? fontSize : fontSize * 0.62;
  }
  return width;
}

export function wrapText(text: string, maxWidth: number, fontSize: number, maxLines = 2): string[] {
  const tokens = text.split(/(\s+)/);
  const lines: string[] = [];
  let line = '';
  const pushLine = () => {
    lines.push(line.trim());
    line = '';
  };
  for (const token of tokens) {
    if (textWidth(line + token, fontSize) <= maxWidth) {
      line += token;
      continue;
    }
    if (textWidth(token, fontSize) > maxWidth) {
      if (line.trim()) pushLine();
      let chunk = '';
      for (const char of token) {
        if (textWidth(chunk + char, fontSize) > maxWidth && chunk) {
          lines.push(chunk.trim());
          chunk = char;
        } else {
          chunk += char;
        }
      }
      line = chunk;
      continue;
    }
    if (line.trim()) pushLine();
    line = token.trimStart();
  }
  if (line.trim()) pushLine();
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1] ?? '';
  while (textWidth(`${last}…`, fontSize) > maxWidth && last.length > 1) {
    last = last.slice(0, -1);
  }
  kept[maxLines - 1] = `${last}…`;
  return kept;
}

/* ------------------------------------------------------------------ */
/* Graph index                                                        */
/* ------------------------------------------------------------------ */

export interface GraphIndex {
  data: GraphData;
  byKey: Map<string, GraphNode>;
  out: Map<string, GraphEdge[]>;
  incoming: Map<string, GraphEdge[]>;
  containsChildren: Map<string, string[]>;
  containsParents: Map<string, string[]>;
  orphanKeys: string[];
  orphanSet: Set<string>;
  componentCount: number;
  isolatedComponentCount: number;
  weightOf: (key: string) => number;
}

export function buildIndex(data: GraphData): GraphIndex {
  const byKey = new Map<string, GraphNode>();
  for (const node of data.nodes) byKey.set(node.key, node);

  const out = new Map<string, GraphEdge[]>();
  const incoming = new Map<string, GraphEdge[]>();
  const containsChildren = new Map<string, string[]>();
  const containsParents = new Map<string, string[]>();

  for (const edge of data.edges) {
    pushMap(out, edge.from, edge);
    pushMap(incoming, edge.to, edge);
    if (edge.type === 'contains') {
      pushMap(containsChildren, edge.from, edge.to);
      pushMap(containsParents, edge.to, edge.from);
    }
  }

  // Downstream material weight: every node reachable through any outgoing
  // relation (containment, evidence, surface, control, governance).
  const weightCache = new Map<string, number>();
  const weightOf = (key: string): number => {
    const cached = weightCache.get(key);
    if (cached !== undefined) return cached;
    const seen = new Set<string>([key]);
    const stack = [key];
    while (stack.length) {
      const current = stack.pop()!;
      for (const edge of out.get(current) ?? []) {
        if (!byKey.has(edge.to) || seen.has(edge.to)) continue;
        seen.add(edge.to);
        stack.push(edge.to);
      }
    }
    const weight = Math.max(1, seen.size);
    weightCache.set(key, weight);
    return weight;
  };

  // Undirected connected components (cheap O(n + e)).
  const adjacency = new Map<string, string[]>();
  for (const node of data.nodes) adjacency.set(node.key, []);
  for (const edge of data.edges) {
    adjacency.get(edge.from)?.push(edge.to);
    adjacency.get(edge.to)?.push(edge.from);
  }
  const visited = new Set<string>();
  let componentCount = 0;
  let isolatedComponentCount = 0;
  for (const node of data.nodes) {
    if (visited.has(node.key)) continue;
    componentCount += 1;
    const queue = [node.key];
    visited.add(node.key);
    let size = 0;
    while (queue.length) {
      const current = queue.pop()!;
      size += 1;
      for (const next of adjacency.get(current) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    if (size === 1) isolatedComponentCount += 1;
  }

  const orphanKeys = data.orphans.filter((key) => byKey.has(key));

  return {
    data,
    byKey,
    out,
    incoming,
    containsChildren,
    containsParents,
    orphanKeys,
    orphanSet: new Set(data.orphans),
    componentCount,
    isolatedComponentCount,
    weightOf,
  };
}

function pushMap<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Containment-only ancestry, root first. */
export function containmentTrail(index: GraphIndex, key: string): string[] {
  const trail: string[] = [key];
  const seen = new Set<string>([key]);
  let current = key;
  for (let guard = 0; guard < 12; guard += 1) {
    const parents = index.containsParents.get(current) ?? [];
    // Prefer a domain -> capability chain; fall back to any parent.
    const parent = parents[0];
    if (!parent || seen.has(parent)) break;
    seen.add(parent);
    trail.unshift(parent);
    current = parent;
  }
  return trail;
}

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

export interface SearchMatch {
  key: string;
  score: number;
}

export function searchNodes(index: GraphIndex, query: string, locale: Locale, limit = 12): SearchMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const matches: SearchMatch[] = [];
  for (const node of index.data.nodes) {
    const name = node.name[locale]?.toLowerCase() ?? '';
    const nameEn = node.name.en.toLowerCase();
    const nameZh = node.name.zh.toLowerCase();
    const id = node.id.toLowerCase();
    const key = node.key.toLowerCase();
    let score = 0;
    if (name === q || id === q || key === q) score = 100;
    else if (name.startsWith(q) || id.startsWith(q)) score = 80;
    else if (name.includes(q) || nameEn.includes(q) || nameZh.includes(q) || id.includes(q) || key.includes(q))
      score = 50;
    else {
      // Token-wise matching for multi-word queries.
      const tokens = q.split(/\s+/).filter(Boolean);
      const haystack = `${name} ${nameEn} ${nameZh} ${id} ${key}`;
      if (tokens.length > 1 && tokens.every((token) => haystack.includes(token))) score = 30;
    }
    if (score > 0) matches.push({ key: node.key, score });
  }
  return matches.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key)).slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* View construction                                                   */
/* ------------------------------------------------------------------ */

export type GraphLevel = 0 | 1 | 2 | 3;

export interface ViewNode {
  key: string;
  kind: Kind | 'aggregate';
  label: string;
  radius: number;
  tier: number;
  role: 'center' | 'parent' | 'child' | 'leaf' | 'aggregate';
  weight: number;
  orphan?: boolean;
  aggCount?: number;
  aggKind?: Kind;
}

export interface ViewEdge {
  id: string;
  from: string;
  to: string;
  type: EdgeType;
  virtual?: boolean;
}

export interface BuiltGraph {
  nodes: ViewNode[];
  edges: ViewEdge[];
  trail: string[];
  level: GraphLevel;
  centerKey: string;
  hiddenCount: number;
  /** Keys of aggregate markers that can be expanded. */
  aggregateKeys: string[];
}

export interface ViewRequest {
  type: 'city' | 'domain' | 'capability' | 'feature' | 'focus';
  key?: string;
  /** domain depth: 1 = capabilities only, 2 = +features, 3 = +requirements */
  depth?: 1 | 2 | 3;
  /** Include aggregate-hidden members. */
  expanded?: boolean;
}

const FOCUS_NEIGHBOR_CAP = 48;
const SHARED_REQ_CAP = 12;

function radiusFor(weight: number, kind: Kind | 'aggregate', role: ViewNode['role']): number {
  if (kind === 'aggregate') return 15;
  const base = 13 + Math.sqrt(Math.max(1, weight)) * 2.05;
  let radius = Math.min(42, base);
  if (kind === 'root') radius = 44;
  if (role === 'center' && kind !== 'root') radius = Math.min(40, radius * 1.12 + 2);
  if (kind === 'gate' || kind === 'requirement' || kind === 'surface' || kind === 'action') {
    radius = Math.min(20, Math.max(12, radius * 0.92));
  }
  return Math.round(radius);
}

function makeViewNode(
  index: GraphIndex,
  key: string,
  tier: number,
  role: ViewNode['role'],
  labelOverride?: string,
): ViewNode | null {
  const node = index.byKey.get(key);
  if (!node) return null;
  const weight = index.weightOf(key);
  return {
    key,
    kind: node.kind,
    label: labelOverride ?? node.name.en,
    radius: radiusFor(weight, node.kind, role),
    tier,
    role,
    weight,
    orphan: index.orphanSet.has(key),
  };
}

function edgeId(edge: GraphEdge, index: number): string {
  return `${edge.from}->${edge.to}:${edge.type}:${index}`;
}

function collectEdges(
  index: GraphIndex,
  included: Set<string>,
  types?: Set<string>,
): ViewEdge[] {
  const result: ViewEdge[] = [];
  let i = 0;
  for (const edge of index.data.edges) {
    if (!included.has(edge.from) || !included.has(edge.to)) continue;
    if (types && !types.has(edge.type)) continue;
    result.push({
      id: edgeId(edge, i++),
      from: edge.from,
      to: edge.to,
      type: (EDGE_STYLE[edge.type] ? edge.type : 'contains') as EdgeType,
    });
  }
  return result;
}

function aggregateNode(key: string, count: number): ViewNode {
  return {
    key,
    kind: 'aggregate',
    label: '',
    radius: 16,
    tier: 1,
    role: 'aggregate',
    weight: count,
  };
}

/** Build the overview city: root + apps + domains. */
export function buildCity(index: GraphIndex): BuiltGraph {
  const rootKey = index.data.root;
  const apps = index.data.nodes.filter((n) => n.kind === 'app').map((n) => n.key);
  const domains = index.data.nodes.filter((n) => n.kind === 'domain').map((n) => n.key);
  const included = new Set<string>([rootKey, ...apps, ...domains]);

  const nodes: ViewNode[] = [];
  const root = makeViewNode(index, rootKey, 0, 'center');
  if (root) nodes.push(root);
  for (const key of apps) {
    const node = makeViewNode(index, key, 1, 'child');
    if (node) nodes.push(node);
  }
  for (const key of domains) {
    const node = makeViewNode(index, key, 1, 'child');
    if (node) nodes.push(node);
  }

  const edges = collectEdges(index, included);
  return {
    nodes,
    edges,
    trail: [rootKey],
    level: 0,
    centerKey: rootKey,
    hiddenCount: 0,
    aggregateKeys: [],
  };
}

/** Domain neighborhood: domain -> capabilities -> features (+ requirements). */
export function buildDomain(
  index: GraphIndex,
  domainKey: string,
  depth: 1 | 2 | 3,
): BuiltGraph {
  const included = new Set<string>([domainKey]);
  const nodes: ViewNode[] = [];
  const center = makeViewNode(index, domainKey, 0, 'center');
  if (center) nodes.push(center);

  const domainEdges = index.out.get(domainKey) ?? [];
  const capKeys = domainEdges
    .filter((e) => e.type === 'contains' && index.byKey.get(e.to)?.kind === 'capability')
    .map((e) => e.to);
  const directFeatureKeys = domainEdges
    .filter((e) => e.type === 'contains' && index.byKey.get(e.to)?.kind === 'feature')
    .map((e) => e.to);
  const requirementKeys = domainEdges
    .filter((e) => e.type === 'contains' && index.byKey.get(e.to)?.kind === 'requirement')
    .map((e) => e.to);

  // Stable, importance-ordered listing: heaviest capabilities first.
  capKeys.sort((a, b) => index.weightOf(b) - index.weightOf(a));

  for (const key of capKeys) {
    included.add(key);
    const node = makeViewNode(index, key, 1, 'child');
    if (node) nodes.push(node);
  }
  for (const key of directFeatureKeys) {
    included.add(key);
    const node = makeViewNode(index, key, 1, 'child');
    if (node) nodes.push(node);
  }

  if (depth >= 2) {
    for (const capKey of capKeys) {
      const featureKeys = (index.containsChildren.get(capKey) ?? []).filter(
        (key) => index.byKey.get(key)?.kind === 'feature',
      );
      for (const key of featureKeys) {
        if (included.has(key)) continue;
        included.add(key);
        const node = makeViewNode(index, key, 2, 'leaf');
        if (node) nodes.push(node);
      }
    }
  }

  if (depth >= 3) {
    for (const key of requirementKeys) {
      included.add(key);
      const node = makeViewNode(index, key, 2, 'leaf');
      if (node) nodes.push(node);
    }
  }

  const edges = collectEdges(index, included, new Set(['contains']));
  return {
    nodes,
    edges,
    trail: containmentTrail(index, domainKey),
    level: depth === 1 ? 1 : depth === 2 ? 2 : 3,
    centerKey: domainKey,
    hiddenCount: 0,
    aggregateKeys: [],
  };
}

/** Capability room: capability + its features, parent domain as context.
 *  With furnishings, the gates/surfaces/actions of those features are added
 *  as the deepest tier (the "expand one level" step). */
export function buildCapability(index: GraphIndex, capKey: string, withFurnishings = false): BuiltGraph {
  const included = new Set<string>([capKey]);
  const nodes: ViewNode[] = [];
  const center = makeViewNode(index, capKey, 0, 'center');
  if (center) nodes.push(center);

  const parentKeys = index.containsParents.get(capKey) ?? [];
  const domainKey = parentKeys.find((key) => index.byKey.get(key)?.kind === 'domain');
  if (domainKey) {
    included.add(domainKey);
    const parent = makeViewNode(index, domainKey, 1, 'parent');
    if (parent) nodes.push(parent);
  }

  const featureKeys = (index.containsChildren.get(capKey) ?? []).filter(
    (key) => index.byKey.get(key)?.kind === 'feature',
  );
  for (const key of featureKeys) {
    included.add(key);
    const node = makeViewNode(index, key, 1, 'child');
    if (node) nodes.push(node);
  }

  if (withFurnishings) {
    for (const featureKey of featureKeys) {
      for (const edge of index.out.get(featureKey) ?? []) {
        if (
          edge.type === 'verifiedBy' ||
          edge.type === 'visibleOn' ||
          edge.type === 'controls'
        ) {
          if (included.has(edge.to)) continue;
          included.add(edge.to);
          const node = makeViewNode(index, edge.to, 2, 'leaf');
          if (node) nodes.push(node);
        }
      }
    }
  }

  const edges = collectEdges(index, included);
  return {
    nodes,
    edges,
    trail: containmentTrail(index, capKey),
    level: withFurnishings ? 3 : 2,
    centerKey: capKey,
    hiddenCount: 0,
    aggregateKeys: [],
  };
}

/** Feature room furnishings: gates / surfaces / actions + shared requirements. */
export function buildFeature(index: GraphIndex, featureKey: string, expanded = false): BuiltGraph {
  const included = new Set<string>([featureKey]);
  const nodes: ViewNode[] = [];
  const center = makeViewNode(index, featureKey, 0, 'center');
  if (center) nodes.push(center);

  const parentKeys = index.containsParents.get(featureKey) ?? [];
  const capKey = parentKeys.find((key) => index.byKey.get(key)?.kind === 'capability');
  if (capKey) {
    included.add(capKey);
    const parent = makeViewNode(index, capKey, 1, 'parent');
    if (parent) nodes.push(parent);
  }

  const outEdges = index.out.get(featureKey) ?? [];
  const groups: { type: EdgeType; kind: Kind; keys: string[] }[] = [
    { type: 'verifiedBy', kind: 'gate', keys: [] },
    { type: 'visibleOn', kind: 'surface', keys: [] },
    { type: 'controls', kind: 'action', keys: [] },
  ];
  const gateKeys = new Set<string>();
  for (const group of groups) {
    for (const edge of outEdges) {
      if (edge.type !== group.type) continue;
      if (!index.byKey.has(edge.to)) continue;
      group.keys.push(edge.to);
      if (group.type === 'verifiedBy') gateKeys.add(edge.to);
    }
  }

  for (const group of groups) {
    for (const key of group.keys) {
      included.add(key);
      const node = makeViewNode(index, key, 1, 'leaf');
      if (node) nodes.push(node);
    }
  }

  // Requirements that share at least one gate with this feature.
  const sharedReqKeys: string[] = [];
  for (const [reqKey, reqEdges] of index.out) {
    const reqNode = index.byKey.get(reqKey);
    if (!reqNode || reqNode.kind !== 'requirement') continue;
    for (const edge of reqEdges) {
      if (edge.type === 'verifiedBy' && gateKeys.has(edge.to)) {
        sharedReqKeys.push(reqKey);
        break;
      }
    }
  }
  sharedReqKeys.sort((a, b) => index.weightOf(b) - index.weightOf(a));
  const visibleReqs = expanded ? sharedReqKeys : sharedReqKeys.slice(0, SHARED_REQ_CAP);
  for (const key of visibleReqs) {
    included.add(key);
    const node = makeViewNode(index, key, 2, 'leaf');
    if (node) nodes.push(node);
  }

  const aggregateKeys: string[] = [];
  let hiddenCount = 0;
  if (!expanded && sharedReqKeys.length > SHARED_REQ_CAP) {
    hiddenCount = sharedReqKeys.length - SHARED_REQ_CAP;
    const aggKey = `agg:requirement:${featureKey}`;
    aggregateKeys.push(aggKey);
    nodes.push(aggregateNode(aggKey, hiddenCount));
    included.add(aggKey);
  }

  const edges = collectEdges(index, included);
  // Aggregate marker connects to the feature with a neutral reference edge.
  for (const aggKey of aggregateKeys) {
    edges.push({
      id: `agg-edge-${aggKey}`,
      from: featureKey,
      to: aggKey,
      type: 'verifiedBy',
      virtual: true,
    });
  }

  return {
    nodes,
    edges,
    trail: containmentTrail(index, featureKey),
    level: 3,
    centerKey: featureKey,
    hiddenCount,
    aggregateKeys,
  };
}

/** Generic neighborhood for search / leaf / orphan focus. */
export function buildFocus(index: GraphIndex, key: string, expanded = false): BuiltGraph {
  const included = new Set<string>([key]);
  const nodes: ViewNode[] = [];
  const center = makeViewNode(index, key, 0, 'center');
  if (center) nodes.push(center);

  const neighborKeys: string[] = [];
  const seen = new Set<string>();
  for (const edge of index.out.get(key) ?? []) {
    if (index.byKey.has(edge.to) && !seen.has(edge.to)) {
      seen.add(edge.to);
      neighborKeys.push(edge.to);
    }
  }
  for (const edge of index.incoming.get(key) ?? []) {
    if (index.byKey.has(edge.from) && !seen.has(edge.from)) {
      seen.add(edge.from);
      neighborKeys.push(edge.from);
    }
  }

  const capped = expanded ? neighborKeys : neighborKeys.slice(0, FOCUS_NEIGHBOR_CAP);
  for (const neighborKey of capped) {
    included.add(neighborKey);
    const node = makeViewNode(index, neighborKey, 1, 'leaf');
    if (node) nodes.push(node);
  }

  const aggregateKeys: string[] = [];
  let hiddenCount = 0;
  if (!expanded && neighborKeys.length > FOCUS_NEIGHBOR_CAP) {
    hiddenCount = neighborKeys.length - FOCUS_NEIGHBOR_CAP;
    const aggKey = `agg:focus:${key}`;
    aggregateKeys.push(aggKey);
    nodes.push(aggregateNode(aggKey, hiddenCount));
    included.add(aggKey);
  }

  const edges = collectEdges(index, included);
  for (const aggKey of aggregateKeys) {
    edges.push({ id: `agg-edge-${aggKey}`, from: key, to: aggKey, type: 'contains', virtual: true });
  }

  return {
    nodes,
    edges,
    trail: containmentTrail(index, key),
    level: 3,
    centerKey: key,
    hiddenCount,
    aggregateKeys,
  };
}

export function buildView(index: GraphIndex, request: ViewRequest): BuiltGraph {
  switch (request.type) {
    case 'city':
      return buildCity(index);
    case 'domain':
      return buildDomain(index, request.key ?? index.data.root, request.depth ?? 2);
    case 'capability':
      return buildCapability(index, request.key ?? index.data.root, request.expanded);
    case 'feature':
      return buildFeature(index, request.key ?? index.data.root, request.expanded);
    case 'focus':
      return buildFocus(index, request.key ?? index.data.root, request.expanded);
    default:
      return buildCity(index);
  }
}

/** Pick the richest drill view for a node (used by search and clicks). */
export function drillRequestForKey(index: GraphIndex, key: string): ViewRequest {
  const node = index.byKey.get(key);
  if (!node) return { type: 'city' };
  switch (node.kind) {
    case 'root':
      return { type: 'city' };
    case 'domain':
      return { type: 'domain', key, depth: 2 };
    case 'capability':
      return { type: 'capability', key };
    case 'feature':
      return { type: 'feature', key };
    case 'app':
      return { type: 'city' };
    default:
      return { type: 'focus', key };
  }
}

/* ------------------------------------------------------------------ */
/* Force layout engine (deterministic, seeded, collision aware)        */
/* ------------------------------------------------------------------ */

export interface Point {
  x: number;
  y: number;
}

export interface LayoutOptions {
  iterations?: number;
  seed?: number;
  locale?: Locale;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SimNode {
  key: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  collision: number;
  tier: number;
  fixed: boolean;
  labelW?: number;
  labelH?: number;
}

const LABEL_CLEARANCE = 26;
const SPRING_GAP = 34;
const LINE_HEIGHT = 15;
const REPULSE_STRENGTH = 5200;
const SPRING_STRENGTH = 0.022;
const CENTER_GRAVITY = 0.006;
const DAMPING = 0.82;

export interface LabelMetrics {
  lines: string[];
  fontSize: number;
  width: number;
  height: number;
}

/** Shared label geometry so the renderer and the collision engine agree. */
export function measureNodeLabel(
  viewNode: ViewNode,
  node: GraphNode | undefined,
  locale: Locale,
): LabelMetrics {
  if (viewNode.kind === 'aggregate') {
    const text = `+${viewNode.aggCount ?? viewNode.weight}`;
    const fontSize = 11;
    return { lines: [text], fontSize, width: textWidth(text, fontSize), height: LINE_HEIGHT };
  }
  const fontSize = viewNode.role === 'center' ? 13.5 : viewNode.kind === 'gate' ? 11 : 12;
  const maxWidth =
    viewNode.role === 'center' ? 178 : viewNode.tier === 1 ? 138 : 118;
  const text = node ? node.name[locale] || node.name.en : viewNode.label;
  const lines = wrapText(text, maxWidth, fontSize, 2);
  const width = Math.max(...lines.map((line) => textWidth(line, fontSize)), 24);
  return { lines, fontSize, width, height: lines.length * LINE_HEIGHT };
}

/**
 * Synchronous force-directed settle. Seeds nodes on hierarchy rings, then
 * runs repulsion + springs + label-aware collision relaxation. Output is
 * deterministic for a given graph and seed, which keeps screenshots stable.
 */
export function computeLayout(
  index: GraphIndex,
  graph: BuiltGraph,
  options: LayoutOptions = {},
): Record<string, Point> {
  const iterations = options.iterations ?? 460;
  const locale = options.locale ?? 'zh';
  const random = mulberry32(options.seed ?? 20261211);

  const sim = new Map<string, SimNode>();
  const tierGroups = new Map<number, ViewNode[]>();
  for (const viewNode of graph.nodes) {
    const label = measureNodeLabel(viewNode, index.byKey.get(viewNode.key), locale);
    sim.set(viewNode.key, {
      key: viewNode.key,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      radius: viewNode.radius,
      collision: viewNode.radius + LABEL_CLEARANCE,
      tier: viewNode.tier,
      fixed: viewNode.role === 'center',
      labelW: label.width,
      labelH: label.height,
    });
    const group = tierGroups.get(viewNode.tier) ?? [];
    group.push(viewNode);
    tierGroups.set(viewNode.tier, group);
  }

  // Hierarchical ring seed. Tier 0 stays at origin; each outer tier is placed
  // on a ring, with tier-2 nodes clustered around their tier-1 parent.
  const centerKey = graph.centerKey;
  const parentOf = new Map<string, string>();
  for (const edge of graph.edges) {
    if (!parentOf.has(edge.to)) parentOf.set(edge.to, edge.from);
  }

  for (const [tier, group] of tierGroups) {
    if (tier === 0) {
      for (const node of group) {
        const s = sim.get(node.key)!;
        s.x = 0;
        s.y = 0;
      }
      continue;
    }
    if (tier === 1) {
      const radius = 250 + group.length * 6;
      group.forEach((node, index) => {
        const s = sim.get(node.key)!;
        const angle = -Math.PI / 2 + (index / Math.max(1, group.length)) * Math.PI * 2 + (random() - 0.5) * 0.12;
        s.x = Math.cos(angle) * radius;
        s.y = Math.sin(angle) * radius;
      });
    } else {
      // Cluster outer nodes around their parent's seeded position.
      const byParent = new Map<string, ViewNode[]>();
      for (const node of group) {
        const parentKey = parentOf.get(node.key) ?? centerKey;
        const list = byParent.get(parentKey) ?? [];
        list.push(node);
        byParent.set(parentKey, list);
      }
      for (const [parentKey, children] of byParent) {
        const parent = sim.get(parentKey) ?? sim.get(centerKey)!;
        const baseAngle = Math.atan2(parent.y, parent.x);
        children.forEach((node, index) => {
          const s = sim.get(node.key)!;
          const spread = 0.5;
          const angle = baseAngle + (index - (children.length - 1) / 2) * spread + (random() - 0.5) * 0.2;
          const distance = parent.collision + node.radius + 96 + index * 10;
          s.x = parent.x + Math.cos(angle) * distance;
          s.y = parent.y + Math.sin(angle) * distance;
        });
      }
    }
  }

  const nodes = [...sim.values()];
  const edgeList = graph.edges.filter((edge) => sim.has(edge.from) && sim.has(edge.to));

  const applyCollision = (strength: number) => {
    for (let i = 0; i < nodes.length; i += 1) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j += 1) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distance = Math.hypot(dx, dy);
        if (distance === 0) {
          dx = (random() - 0.5) * 0.8;
          dy = (random() - 0.5) * 0.8;
          distance = Math.hypot(dx, dy) || 0.01;
        }
        const minDistance = a.collision + b.collision;
        if (distance < minDistance) {
          const overlap = (minDistance - distance) * strength;
          const ux = dx / distance;
          const uy = dy / distance;
          if (!a.fixed && !b.fixed) {
            a.x -= ux * overlap * 0.5;
            a.y -= uy * overlap * 0.5;
            b.x += ux * overlap * 0.5;
            b.y += uy * overlap * 0.5;
          } else if (a.fixed && !b.fixed) {
            b.x += ux * overlap;
            b.y += uy * overlap;
          } else if (!a.fixed && b.fixed) {
            a.x -= ux * overlap;
            a.y -= uy * overlap;
          }
        }
      }
    }
  };

  // Union box of the circle and its below-label. Resolves label/label and
  // label/circle overlaps by pushing along the smallest penetration axis.
  const boxOf = (node: SimNode) => {
    const labelW = node.labelW ?? 60;
    const labelH = node.labelH ?? 15;
    const halfW = Math.max(node.radius + 4, labelW / 2 + 5);
    const halfH = node.radius + (labelH + 8) / 2;
    const centerOffsetY = (labelH + 1) / 2;
    return { halfW, halfH, centerOffsetY };
  };

  const applyBoxCollision = (strength: number) => {
    for (let i = 0; i < nodes.length; i += 1) {
      const a = nodes[i];
      const ba = boxOf(a);
      for (let j = i + 1; j < nodes.length; j += 1) {
        const b = nodes[j];
        const bb = boxOf(b);
        const dx = b.x - a.x;
        const dy = b.y + bb.centerOffsetY - (a.y + ba.centerOffsetY);
        const overlapX = ba.halfW + bb.halfW - Math.abs(dx);
        const overlapY = ba.halfH + bb.halfH - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;
        if (overlapX < overlapY) {
          const push = overlapX * strength;
          const sign = dx === 0 ? (random() > 0.5 ? 1 : -1) : Math.sign(dx);
          if (!a.fixed && !b.fixed) {
            a.x -= sign * push * 0.5;
            b.x += sign * push * 0.5;
          } else if (a.fixed && !b.fixed) {
            b.x += sign * push;
          } else if (!a.fixed && b.fixed) {
            a.x -= sign * push;
          }
        } else {
          const push = overlapY * strength;
          const sign = dy === 0 ? (random() > 0.5 ? 1 : -1) : Math.sign(dy);
          if (!a.fixed && !b.fixed) {
            a.y -= sign * push * 0.5;
            b.y += sign * push * 0.5;
          } else if (a.fixed && !b.fixed) {
            b.y += sign * push;
          } else if (!a.fixed && b.fixed) {
            a.y -= sign * push;
          }
        }
      }
    }
  };

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const alpha = 1 - iteration / iterations;

    // Repulsion.
    for (let i = 0; i < nodes.length; i += 1) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j += 1) {
        const b = nodes[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const distanceSq = dx * dx + dy * dy;
        if (distanceSq > 900 * 900 || distanceSq < 0.01) continue;
        const distance = Math.sqrt(distanceSq);
        const force = (REPULSE_STRENGTH * alpha) / distanceSq;
        const fx = (dx / distance) * force;
        const fy = (dy / distance) * force;
        if (!a.fixed) {
          a.vx += fx;
          a.vy += fy;
        }
        if (!b.fixed) {
          b.vx -= fx;
          b.vy -= fy;
        }
      }
    }

    // Springs.
    for (const edge of edgeList) {
      const a = sim.get(edge.from)!;
      const b = sim.get(edge.to)!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy) || 0.01;
      const target = a.collision + b.collision + SPRING_GAP;
      const displacement = (distance - target) * SPRING_STRENGTH * (0.4 + alpha * 0.6);
      const fx = (dx / distance) * displacement;
      const fy = (dy / distance) * displacement;
      if (!a.fixed) {
        a.vx += fx;
        a.vy += fy;
      }
      if (!b.fixed) {
        b.vx -= fx;
        b.vy -= fy;
      }
    }

    // Integrate + weak centering.
    for (const node of nodes) {
      if (node.fixed) {
        node.vx = 0;
        node.vy = 0;
        continue;
      }
      node.vx = (node.vx - node.x * CENTER_GRAVITY) * DAMPING;
      node.vy = (node.vy - node.y * CENTER_GRAVITY) * DAMPING;
      node.x += node.vx;
      node.y += node.vy;
    }

    applyCollision(0.6);
    applyBoxCollision(0.55);
  }

  // Deterministic collision-only polish so circles and labels never overlap.
  for (let pass = 0; pass < 120; pass += 1) {
    applyCollision(1);
    applyBoxCollision(0.9);
  }

  // Center the settled bounding box (including labels) on the origin.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const box = boxOf(node);
    minX = Math.min(minX, node.x - box.halfW);
    maxX = Math.max(maxX, node.x + box.halfW);
    minY = Math.min(minY, node.y - node.radius - 4);
    maxY = Math.max(maxY, node.y + node.radius + 4 + (node.labelH ?? 15));
  }
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  const positions: Record<string, Point> = {};
  for (const node of nodes) {
    positions[node.key] = { x: node.x - centerX, y: node.y - centerY };
  }
  return positions;
}

/** Re-relax from a current position map (used after node drag). */
export function relaxPositions(graph: BuiltGraph, current: Record<string, Point>, passes = 140): Record<string, Point> {
  const random = mulberry32(99);
  const sim = new Map<string, SimNode>();
  for (const viewNode of graph.nodes) {
    const point = current[viewNode.key] ?? { x: 0, y: 0 };
    sim.set(viewNode.key, {
      key: viewNode.key,
      x: point.x,
      y: point.y,
      vx: 0,
      vy: 0,
      radius: viewNode.radius,
      collision: viewNode.radius + LABEL_CLEARANCE,
      tier: viewNode.tier,
      fixed: viewNode.role === 'center',
    });
  }
  const nodes = [...sim.values()];
  const edgeList = graph.edges.filter((edge) => sim.has(edge.from) && sim.has(edge.to));

  for (let pass = 0; pass < passes; pass += 1) {
    for (const edge of edgeList) {
      const a = sim.get(edge.from)!;
      const b = sim.get(edge.to)!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy) || 0.01;
      const target = a.collision + b.collision + SPRING_GAP;
      const displacement = (distance - target) * 0.03;
      const fx = (dx / distance) * displacement;
      const fy = (dy / distance) * displacement;
      if (!a.fixed) {
        a.x += fx;
        a.y += fy;
      }
      if (!b.fixed) {
        b.x -= fx;
        b.y -= fy;
      }
    }
    for (let i = 0; i < nodes.length; i += 1) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j += 1) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distance = Math.hypot(dx, dy);
        if (distance === 0) {
          dx = (random() - 0.5) * 0.8;
          dy = (random() - 0.5) * 0.8;
          distance = 0.01;
        }
        const minDistance = a.collision + b.collision;
        if (distance < minDistance) {
          const overlap = (minDistance - distance) * 0.8;
          const ux = dx / distance;
          const uy = dy / distance;
          if (!a.fixed && !b.fixed) {
            a.x -= (ux * overlap) / 2;
            a.y -= (uy * overlap) / 2;
            b.x += (ux * overlap) / 2;
            b.y += (uy * overlap) / 2;
          }
        }
      }
    }
  }
  const result: Record<string, Point> = {};
  for (const node of nodes) result[node.key] = { x: node.x, y: node.y };
  return result;
}

export interface FitTransform {
  k: number;
  x: number;
  y: number;
}

/** Fit a position set into a viewport with padding. */
export function fitTransform(
  positions: Record<string, Point>,
  nodes: ViewNode[],
  width: number,
  height: number,
  padding = 70,
): FitTransform {
  if (width <= 0 || height <= 0) return { k: 1, x: 0, y: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const point = positions[node.key];
    if (!point) continue;
    minX = Math.min(minX, point.x - node.radius - 46);
    maxX = Math.max(maxX, point.x + node.radius + 46);
    minY = Math.min(minY, point.y - node.radius - 10);
    maxY = Math.max(maxY, point.y + node.radius + 40);
  }
  if (!Number.isFinite(minX)) return { k: 1, x: width / 2, y: height / 2 };
  const graphWidth = Math.max(1, maxX - minX);
  const graphHeight = Math.max(1, maxY - minY);
  const k = Math.min(
    (width - padding * 2) / graphWidth,
    (height - padding * 2) / graphHeight,
    1.35,
  );
  const clampedK = Math.max(0.18, k);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  return {
    k: clampedK,
    x: width / 2 - centerX * clampedK,
    y: height / 2 - centerY * clampedK,
  };
}

/** Neighbor key set (both directions) for hover/selection highlighting. */
export function neighborSet(graph: BuiltGraph, key: string): Set<string> {
  const result = new Set<string>([key]);
  for (const edge of graph.edges) {
    if (edge.from === key) result.add(edge.to);
    if (edge.to === key) result.add(edge.from);
  }
  return result;
}
