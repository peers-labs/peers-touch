import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import enGraph from '../../data/product-atlas-graph.en.json';
import zhGraph from '../../data/product-atlas-graph.zh.json';
import { getDict, type Locale } from '../../i18n';

/* ------------------------------------------------------------------ */
/* Data contract (matches product-atlas-graph.*.json)                  */
/* ------------------------------------------------------------------ */

type Kind =
  | 'app'
  | 'domain'
  | 'capability'
  | 'feature'
  | 'gate'
  | 'module'
  | 'requirement'
  | 'surface'
  | 'action';

interface LocalizedText {
  en: string;
  zh: string;
}

interface GraphNode {
  key: string;
  id: string;
  kind: Kind;
  name: LocalizedText;
  summary?: LocalizedText;
  platforms?: string[];
  releaseState?: string;
  counts?: Record<string, number>;
  tier?: string | null;
  runtimeCell?: string | null;
  priority?: string;
  selector?: string;
}

interface GraphEdge {
  from: string;
  to: string;
  type: 'contains' | 'verifiedBy' | string;
}

interface GraphData {
  schemaVersion: string;
  totals: Record<string, number>;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

const GRAPHS: Record<Locale, GraphData> = {
  en: enGraph as unknown as GraphData,
  zh: zhGraph as unknown as GraphData,
};

type LensId = 'user' | 'developer' | 'quality' | 'architect';
const LENS_IDS: LensId[] = ['user', 'developer', 'quality', 'architect'];

const KIND_ORDER: Kind[] = [
  'domain',
  'capability',
  'feature',
  'surface',
  'action',
  'gate',
  'requirement',
  'module',
  'app',
];

const KIND_COLORS: Record<Kind, string> = {
  domain: '#5568d6',
  capability: '#667eea',
  feature: '#2f9e7f',
  surface: '#0e93a8',
  action: '#d6457b',
  gate: '#cf8a2e',
  requirement: '#c25b8a',
  module: '#3d8fb5',
  app: '#765aa2',
};

type EdgeType = 'contains' | 'verifiedBy' | 'visibleOn' | 'controls' | 'governs' | string;

const EDGE_STYLE: Record<string, { color: string; dashed: boolean }> = {
  contains: { color: '#8b95d6', dashed: false },
  verifiedBy: { color: '#c08a4e', dashed: true },
  visibleOn: { color: '#0e93a8', dashed: false },
  controls: { color: '#d6457b', dashed: true },
  governs: { color: '#765aa2', dashed: true },
};

interface LensGroupSpec {
  kind: Kind;
  filter?: (node: GraphNode) => boolean;
  labelKey?: 'devContractGates';
}

/**
 * Each lens is an ordered, filtered projection of the node's DIRECT
 * neighbors. Empty groups are hidden by the renderer.
 */
const LENS_GROUPS: Record<LensId, LensGroupSpec[]> = {
  user: [
    { kind: 'surface' },
    { kind: 'action' },
    { kind: 'feature' },
    { kind: 'requirement' },
    // Journey / e2e gates are the user-visible evidence tier.
    { kind: 'gate', filter: (node) => node.tier === 'env-evidence' },
  ],
  developer: [
    { kind: 'module' },
    // Contract / unit / structure gates (fast CI tiers).
    {
      kind: 'gate',
      filter: (node) => node.tier === 'ci-cheap' || node.tier === 'ci-structure',
      labelKey: 'devContractGates',
    },
    { kind: 'capability' },
    { kind: 'app' },
  ],
  quality: [
    { kind: 'requirement' },
    { kind: 'gate' },
    { kind: 'feature' },
  ],
  architect: [
    { kind: 'domain' },
    { kind: 'capability' },
    { kind: 'module' },
    { kind: 'app' },
  ],
};

const GRAPH_NODE_LIMIT = 12;
const LIST_PAGE_SIZE = 30;

/* ------------------------------------------------------------------ */
/* Pure helpers                                                        */
/* ------------------------------------------------------------------ */

function isCjk(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0xff00 && code <= 0xffef)
  );
}

/** Approximate SVG text width so wrapped chips never overflow.
 *  The 0.62 Latin factor is conservative for the 650-weight UI font. */
function textWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    width += isCjk(code) ? fontSize : fontSize * 0.62;
  }
  return width;
}

/** Greedy token-aware wrap; the final line is ellipsized when overflowing. */
function wrapText(text: string, maxWidth: number, fontSize: number, maxLines = 2): string[] {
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
    // Token itself too long (e.g. a raw selector): split by characters.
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
  while (textWidth(`${last}…`, fontSize) > maxWidth && last.length > 1) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last}…`;
  return kept;
}

function interpolate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match,
  );
}

function readUrlState(): { node: string | null; role: LensId | null } {
  if (typeof window === 'undefined') return { node: null, role: null };
  const params = new URLSearchParams(window.location.search);
  const node = params.get('node');
  const roleRaw = params.get('role');
  const role = LENS_IDS.includes(roleRaw as LensId) ? (roleRaw as LensId) : null;
  return { node, role };
}

interface Incident {
  node: GraphNode;
  edge: GraphEdge;
  direction: 'in' | 'out';
}

interface GraphModel {
  byKey: Map<string, GraphNode>;
  outgoing: Map<string, GraphEdge[]>;
  incoming: Map<string, GraphEdge[]>;
}

function buildModel(graph: GraphData): GraphModel {
  const byKey = new Map<string, GraphNode>();
  for (const node of graph.nodes) byKey.set(node.key, node);
  const outgoing = new Map<string, GraphEdge[]>();
  const incoming = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    const outList = outgoing.get(edge.from) ?? [];
    outList.push(edge);
    outgoing.set(edge.from, outList);
    const inList = incoming.get(edge.to) ?? [];
    inList.push(edge);
    incoming.set(edge.to, inList);
  }
  return { byKey, outgoing, incoming };
}

function incidentNeighbors(model: GraphModel, key: string): Incident[] {
  const incidents: Incident[] = [];
  const seen = new Set<string>();
  for (const edge of model.outgoing.get(key) ?? []) {
    const node = model.byKey.get(edge.to);
    if (!node || seen.has(node.key)) continue;
    seen.add(node.key);
    incidents.push({ node, edge, direction: 'out' });
  }
  for (const edge of model.incoming.get(key) ?? []) {
    const node = model.byKey.get(edge.from);
    if (!node || seen.has(node.key)) continue;
    seen.add(node.key);
    incidents.push({ node, edge, direction: 'in' });
  }
  return incidents;
}

/** Containment path: contains edges upward; evidence/visibility bridges when
 *  the node is a gate or a user surface. Governance edges are NOT containment. */
function buildBreadcrumb(model: GraphModel, key: string): GraphNode[] {
  const start = model.byKey.get(key);
  if (!start) return [];
  const path: GraphNode[] = [start];
  const seen = new Set<string>([key]);
  let currentKey = key;
  const parentPreference: EdgeType[] = ['contains', 'verifiedBy', 'visibleOn', 'controls'];
  for (let guard = 0; guard < 12; guard += 1) {
    const inEdges = model.incoming.get(currentKey) ?? [];
    const edge = parentPreference
      .map((type) => inEdges.find((candidate) => candidate.type === type))
      .find(Boolean);
    if (!edge) break;
    const parent = model.byKey.get(edge.from);
    if (!parent || seen.has(parent.key)) break;
    seen.add(parent.key);
    path.unshift(parent);
    currentKey = parent.key;
  }
  return path;
}

/* ------------------------------------------------------------------ */
/* Composition graph (dependency-free SVG, layered hub layout)         */
/* ------------------------------------------------------------------ */

const PAD = 10;
const ROW_GAP = 8;
const STACK_GAP = 26;
const CENTER_W = 176;
const CENTER_FONT = 13.5;
const CHIP_FONT = 12;
const LINE_H = 15;
const MIN_CHIP_H = 38;
const MIN_CENTER_H = 46;
/** Below this measured width the graph stacks vertically (mobile). */
const STACK_THRESHOLD = 430;
const CHIP_MAX_LINES = 3;

interface LaidNode {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
  fontSize: number;
  color: string;
  center?: boolean;
  more?: boolean;
  node?: GraphNode;
  hiddenCount?: number;
}

interface LaidEdge {
  id: string;
  d: string;
  color: string;
  markerId: string;
  dashed: boolean;
}

interface GraphLayout {
  width: number;
  height: number;
  nodes: LaidNode[];
  edges: LaidEdge[];
  centerX: number;
  centerY: number;
  centerW: number;
  centerH: number;
  edgeTypes: string[];
}

interface RowSpec {
  incident?: Incident;
  more?: number;
  lines: string[];
  h: number;
}

function allocateVisible(incidents: Incident[], expanded: boolean): {
  out: Incident[];
  in: Incident[];
  outHidden: number;
  inHidden: number;
} {
  const out = incidents.filter((item) => item.direction === 'out');
  const incoming = incidents.filter((item) => item.direction === 'in');
  if (expanded || incidents.length <= GRAPH_NODE_LIMIT) {
    return { out, in: incoming, outHidden: 0, inHidden: 0 };
  }
  // Incoming relations (parent containment, governance) are structurally rare
  // and must never collapse into a hidden-only column. Keep them all, then
  // spend the remaining budget on outgoing composition edges.
  const inShown = incoming.slice(0, GRAPH_NODE_LIMIT);
  const remaining = Math.max(0, GRAPH_NODE_LIMIT - inShown.length);
  const outShown = out.slice(0, remaining);
  return {
    out: outShown,
    in: inShown,
    outHidden: out.length - outShown.length,
    inHidden: incoming.length - inShown.length,
  };
}

function buildRow(
  incident: Incident | undefined,
  moreCount: number | undefined,
  chipWidth: number,
  nameOf: (node: GraphNode) => string,
  moreLabel: (count: number) => string,
): RowSpec {
  if (moreCount) {
    return {
      more: moreCount,
      lines: [moreLabel(moreCount)],
      h: 34,
    };
  }
  const name = incident ? nameOf(incident.node) : '';
  const lines = wrapText(name, chipWidth - 34, CHIP_FONT, CHIP_MAX_LINES);
  return {
    incident,
    lines,
    h: Math.max(MIN_CHIP_H, lines.length * LINE_H + 14),
  };
}

function layoutGraph(
  center: GraphNode,
  incidents: Incident[],
  width: number,
  expanded: boolean,
  locale: Locale,
  moreLabel: (count: number) => string,
): GraphLayout {
  const nameOf = (node: GraphNode) => node.name[locale];
  // The canvas always fits the measured container width; expansion only adds
  // rows (the scroll pane handles vertical overflow).
  const canvasW = Math.max(width, 280);

  const { out, in: incoming, outHidden, inHidden } = allocateVisible(incidents, expanded);
  const stacked = canvasW < STACK_THRESHOLD;

  const nodes: LaidNode[] = [];
  const edges: LaidEdge[] = [];
  const edgeTypes = new Set<string>();

  const addEdge = (incident: Incident, d: string) => {
    const style = EDGE_STYLE[incident.edge.type] ?? EDGE_STYLE.contains;
    edgeTypes.add(incident.edge.type);
    edges.push({
      id: `${center.key}-${incident.node.key}-${incident.direction}`,
      d,
      color: style.color,
      markerId: `arx-arrow-${style.color.replace('#', '')}`,
      dashed: style.dashed,
    });
  };

  const pushChip = (
    key: string,
    x: number,
    y: number,
    w: number,
    row: RowSpec,
    node?: GraphNode,
    more = false,
  ) => {
    nodes.push({
      key,
      x,
      y,
      w,
      h: row.h,
      lines: row.lines,
      fontSize: CHIP_FONT,
      color: more ? '#8a90b8' : KIND_COLORS[node!.kind],
      more,
      hiddenCount: row.more,
      node,
    });
  };

  const stackHeight = (rows: RowSpec[]) =>
    rows.reduce((sum, row) => sum + row.h, 0) + Math.max(0, rows.length - 1) * ROW_GAP;

  let centerX = PAD;
  let centerY = PAD;
  let centerW = CENTER_W;
  let centerH = MIN_CENTER_H;
  let height = PAD * 2 + MIN_CENTER_H;

  const centerLinesFor = (w: number) =>
    wrapText(nameOf(center), w - 34, CENTER_FONT, 3);
  const centerHeightFor = (lines: string[]) =>
    Math.max(MIN_CENTER_H, lines.length * LINE_H + 18);

  /* ---------------- Mobile: vertical tree, no crossing connectors ------ */
  if (stacked) {
    const contentW = canvasW - PAD * 2;
    const gutter = 22;
    const railX = PAD + 7;
    const chipX = PAD + gutter;
    const chipW = contentW - gutter;
    centerX = PAD;
    centerY = PAD;
    centerW = contentW;
    const centerLines = centerLinesFor(centerW);
    centerH = centerHeightFor(centerLines);
    nodes.push({
      key: center.key,
      x: centerX,
      y: centerY,
      w: centerW,
      h: centerH,
      lines: centerLines,
      fontSize: CENTER_FONT,
      color: KIND_COLORS[center.kind],
      center: true,
      node: center,
    });

    const rows: RowSpec[] = [
      ...out.map((incident) => buildRow(incident, undefined, chipW, nameOf, moreLabel)),
      ...incoming.map((incident) => buildRow(incident, undefined, chipW, nameOf, moreLabel)),
    ];
    const hiddenTotal = outHidden + inHidden;
    if (hiddenTotal > 0) {
      rows.push(buildRow(undefined, hiddenTotal, chipW, nameOf, moreLabel));
    }

    const rootY = centerY + centerH;
    let y = PAD + centerH + STACK_GAP;
    for (const row of rows) {
      if (row.more) {
        pushChip(`__more`, chipX, y, chipW, row, undefined, true);
        y += row.h + ROW_GAP;
        continue;
      }
      const incident = row.incident!;
      pushChip(incident.node.key, chipX, y, chipW, row, incident.node);
      const cy = y + row.h / 2;
      const r = 6;
      if (incident.direction === 'out') {
        // Root bottom -> rail down -> rounded elbow -> chip left.
        const d =
          `M ${railX} ${rootY} L ${railX} ${cy - r} ` +
          `Q ${railX} ${cy} ${railX + r} ${cy} L ${chipX} ${cy}`;
        addEdge(incident, d);
      } else {
        const d =
          `M ${chipX} ${cy} L ${railX + r} ${cy} ` +
          `Q ${railX} ${cy} ${railX} ${cy - r} L ${railX} ${rootY}`;
        addEdge(incident, d);
      }
      y += row.h + ROW_GAP;
    }
    height = PAD + centerH + STACK_GAP + stackHeight(rows) + PAD;
    return {
      width: canvasW,
      height,
      nodes,
      edges,
      centerX,
      centerY,
      centerW,
      centerH,
      edgeTypes: [...edgeTypes],
    };
  }

  /* --------- Wide layout: hub left, tree spine + wide column ----------- */
  else {
    const gap = 26;
    centerX = PAD;
    centerY = PAD;
    centerW = CENTER_W;
    const centerLines = centerLinesFor(centerW);
    centerH = centerHeightFor(centerLines);
    nodes.push({
      key: center.key,
      x: centerX,
      y: centerY,
      w: centerW,
      h: centerH,
      lines: centerLines,
      fontSize: CENTER_FONT,
      color: KIND_COLORS[center.kind],
      center: true,
      node: center,
    });

    const colX = PAD + CENTER_W + gap;
    const colW = canvasW - PAD * 2 - CENTER_W - gap;
    const busX = colX - 12;
    const rows: RowSpec[] = [
      ...out.map((incident) => buildRow(incident, undefined, colW, nameOf, moreLabel)),
      ...incoming.map((incident) => buildRow(incident, undefined, colW, nameOf, moreLabel)),
    ];
    const hiddenTotal = outHidden + inHidden;
    if (hiddenTotal > 0) {
      rows.push(buildRow(undefined, hiddenTotal, colW, nameOf, moreLabel));
    }

    const hubX = centerX + CENTER_W;
    const hubCy = centerY + centerH / 2;
    let y = PAD;
    for (const row of rows) {
      if (row.more) {
        pushChip(`__more`, colX, y, colW, row, undefined, true);
        y += row.h + ROW_GAP;
        continue;
      }
      const incident = row.incident!;
      pushChip(incident.node.key, colX, y, colW, row, incident.node);
      const cy = y + row.h / 2;
      const r = 6;
      // Orthogonal elbow tree: shared spine in the gap, rounded stub into chip.
      const d =
        incident.direction === 'out'
          ? `M ${hubX} ${hubCy} L ${busX} ${hubCy} L ${busX} ${cy - r} ` +
            `Q ${busX} ${cy} ${busX + r} ${cy} L ${colX} ${cy}`
          : `M ${colX} ${cy} L ${busX + r} ${cy} Q ${busX} ${cy} ${busX} ${cy - r} ` +
            `L ${busX} ${hubCy} L ${hubX} ${hubCy}`;
      addEdge(incident, d);
      y += row.h + ROW_GAP;
    }
    height = PAD * 2 + Math.max(centerH, stackHeight(rows));
    return {
      width: canvasW,
      height,
      nodes,
      edges,
      centerX,
      centerY,
      centerW,
      centerH,
      edgeTypes: [...edgeTypes],
    };
  }
}

interface GraphProps {
  center: GraphNode;
  incidents: Incident[];
  locale: Locale;
  labels: {
    more: (count: number) => string;
    hint: string;
    legend: string;
    edgeLabels: Record<string, string>;
  };
  onDrill: (key: string) => void;
}

function CompositionGraph({ center, incidents, locale, labels, onDrill }: GraphProps) {
  const [expanded, setExpanded] = useState(false);
  const [containerWidth, setContainerWidth] = useState(480);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const measure = () => setContainerWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(
    () => layoutGraph(center, incidents, containerWidth, expanded, locale, (count) => labels.more(count)),
    [center, incidents, containerWidth, expanded, locale, labels],
  );

  // Compact/stacked layouts start at the top-left so the hub and first column
  // are visible. Panned expanded canvases frame the center node horizontally.
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    container.scrollTop = 0;
    if (layout.width > container.clientWidth + 1) {
      const target = layout.centerX + layout.centerW / 2 - container.clientWidth / 2;
      container.scrollLeft = Math.max(0, target);
    } else {
      container.scrollLeft = 0;
    }
  }, [center.key, expanded, layout.width, layout.centerX, layout.centerW, containerWidth]);

  const presentKinds = useMemo(() => {
    const kinds = new Set<Kind>([center.kind]);
    for (const incident of incidents) kinds.add(incident.node.kind);
    return KIND_ORDER.filter((kind) => kinds.has(kind));
  }, [center, incidents]);

  const kindName = (kind: Kind): string => getDict(locale).atlas.recipe.kind[kind];

  const handleKeyDown = (event: ReactKeyboardEvent<SVGGElement>, key: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onDrill(key);
    }
  };

  const markerColors = useMemo(
    () => [...new Set(layout.edges.map((edge) => edge.color))],
    [layout.edges],
  );

  return (
    <div className="arx-graph">
      <div className="arx-graph__scroll" ref={scrollRef}>
        <svg
          className="arx-graph__svg"
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="img"
          aria-label={labels.hint}
        >
          <defs>
            {markerColors.map((color) => (
              <marker
                key={color}
                id={`arx-arrow-${color.replace('#', '')}`}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill={color} />
              </marker>
            ))}
          </defs>

          {layout.edges.map((edge) => (
            <path
              key={edge.id}
              d={edge.d}
              fill="none"
              stroke={edge.color}
              strokeWidth={1.6}
              strokeOpacity={0.55}
              strokeDasharray={edge.dashed ? '5 4' : undefined}
              markerEnd={`url(#${edge.markerId})`}
            />
          ))}

          {layout.nodes.map((node) => {
            const isMore = Boolean(node.more);
            const isCenter = Boolean(node.center);
            const textX = isMore ? node.w / 2 : isCenter ? 24 : 22;
            const textAnchor = isMore ? 'middle' : 'start';
            const firstBaseline =
              node.h / 2 - ((node.lines.length - 1) * LINE_H) / 2 + node.fontSize * 0.36;
            return (
              <g
                key={node.key}
                className={`arx-gnode${isCenter ? ' arx-gnode--center' : ''}${
                  isMore ? ' arx-gnode--more' : ''
                }`}
                transform={`translate(${node.x}, ${node.y})`}
                role={isMore ? undefined : 'button'}
                tabIndex={isMore ? -1 : 0}
                aria-label={
                  node.node
                    ? `${kindName(node.node.kind)}: ${node.node.name[locale]}`
                    : node.lines.join(' ')
                }
                onClick={() => {
                  if (isMore) setExpanded(true);
                  else if (node.node) onDrill(node.node.key);
                }}
                onKeyDown={(event) => {
                  if (isMore) return;
                  handleKeyDown(event, node.key);
                }}
              >
                <rect
                  className="arx-gnode__rect"
                  width={node.w}
                  height={node.h}
                  rx={isCenter ? 13 : 10}
                  fill={
                    isCenter
                      ? '#ffffff'
                      : isMore
                        ? 'rgba(138,144,184,0.08)'
                        : `${node.color}12`
                  }
                  stroke={node.color}
                  strokeOpacity={isMore ? 0.75 : isCenter ? 0.95 : 0.5}
                  strokeWidth={isCenter ? 2 : 1.4}
                  strokeDasharray={isMore ? '5 4' : undefined}
                />
                {!isMore && (
                  <circle cx={12} cy={node.h / 2} r={isCenter ? 5 : 4} fill={node.color} />
                )}
                <text
                  className="arx-gnode__label"
                  x={textX}
                  y={firstBaseline}
                  textAnchor={textAnchor}
                  fontSize={node.fontSize}
                  fontWeight={isCenter ? 800 : 650}
                  fill="#282c4e"
                >
                  {node.lines.map((line, index) => (
                    <tspan key={index} x={textX} dy={index === 0 ? 0 : LINE_H}>
                      {line}
                    </tspan>
                  ))}
                </text>
                {node.node && (
                  <title>
                    {`${kindName(node.node.kind)} · ${node.node.name.en} / ${node.node.name.zh}`}
                  </title>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {incidents.length > GRAPH_NODE_LIMIT && (
        <button
          type="button"
          className="arx-graph__toggle"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? getDict(locale).atlas.recipe.showLess
            : interpolate(getDict(locale).atlas.recipe.showAll, {
                count: incidents.length,
              })}
        </button>
      )}

      <div className="arx-legend" aria-label={labels.legend}>
        {presentKinds.map((kind) => (
          <span className="arx-legend__item" key={kind}>
            <span className="arx-legend__dot" style={{ background: KIND_COLORS[kind] }} />
            {kindName(kind)}
          </span>
        ))}
        {layout.edgeTypes.length > 0 && <span className="arx-legend__sep" aria-hidden="true" />}
        {layout.edgeTypes.map((type) => {
          const style = EDGE_STYLE[type] ?? EDGE_STYLE.contains;
          const edgeLabel = labels.edgeLabels[type] ?? type;
          return (
            <span className="arx-legend__item" key={type}>
              <svg width="22" height="8" aria-hidden="true">
                <line
                  x1="0"
                  y1="4"
                  x2="18"
                  y2="4"
                  stroke={style.color}
                  strokeWidth="1.6"
                  strokeDasharray={style.dashed ? '4 3' : undefined}
                />
                <path d="M18 1 L22 4 L18 7 Z" fill={style.color} />
              </svg>
              {edgeLabel}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main island                                                         */
/* ------------------------------------------------------------------ */

interface RecipeExplorerProps {
  locale: Locale;
}

export default function RecipeExplorer({ locale }: RecipeExplorerProps) {
  const dict = getDict(locale);
  const recipeText = dict.atlas.recipe;
  const graph = GRAPHS[locale];
  const model = useMemo(() => buildModel(graph), [graph]);

  const [open, setOpen] = useState(false);
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  const [role, setRole] = useState<LensId>('user');
  const [stack, setStack] = useState<string[]>([]);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [invalidKey, setInvalidKey] = useState<string | null>(null);

  const stackRef = useRef<string[]>([]);
  const roleRef = useRef<LensId>(role);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  roleRef.current = role;

  const currentNode = currentKey ? model.byKey.get(currentKey) ?? null : null;

  const replaceUrl = useCallback((key: string, lens: LensId) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('node', key);
    url.searchParams.set('role', lens);
    window.history.replaceState({ atlasRecipe: key }, '', url.toString());
  }, []);

  const clearUrl = useCallback(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.delete('node');
    url.searchParams.delete('role');
    window.history.replaceState(null, '', url.toString());
  }, []);

  const resetGroupExpansion = useCallback(() => setExpandedGroups({}), []);

  const openKey = useCallback(
    (key: string, options?: { resetStack?: boolean; lens?: LensId }) => {
      if (!model.byKey.has(key)) {
        setInvalidKey(key);
        setCurrentKey(null);
        setOpen(true);
        return;
      }
      setInvalidKey(null);
      const nextLens = options?.lens ?? roleRef.current;
      if (options?.lens) setRole(options.lens);
      setCurrentKey(key);
      resetGroupExpansion();
      if (options?.resetStack) {
        stackRef.current = [key];
        setStack([key]);
      } else {
        const previous = stackRef.current;
        const base = previous.length > 0 ? previous : [key];
        if (base[base.length - 1] !== key) {
          const nextStack = [...base, key];
          stackRef.current = nextStack;
          setStack(nextStack);
        }
      }
      replaceUrl(key, nextLens);
      setOpen(true);
    },
    [model, replaceUrl, resetGroupExpansion],
  );

  const drill = useCallback(
    (key: string) => {
      openKey(key, { resetStack: false });
    },
    [openKey],
  );

  const goBack = useCallback(() => {
    const previous = stackRef.current;
    if (previous.length <= 1) return;
    const nextStack = previous.slice(0, -1);
    stackRef.current = nextStack;
    setStack(nextStack);
    const key = nextStack[nextStack.length - 1];
    setCurrentKey(key);
    setInvalidKey(null);
    resetGroupExpansion();
    replaceUrl(key, roleRef.current);
  }, [replaceUrl, resetGroupExpansion]);

  const close = useCallback(() => {
    setOpen(false);
    clearUrl();
  }, [clearUrl]);

  const changeRole = useCallback(
    (lens: LensId) => {
      setRole(lens);
      roleRef.current = lens;
      setExpandedGroups({});
      if (currentKey) replaceUrl(currentKey, lens);
    },
    [currentKey, replaceUrl],
  );

  /* Initial deep link + global events (mount once). */
  useEffect(() => {
    const initial = readUrlState();
    if (initial.node && GRAPHS[locale] && buildModel(GRAPHS[locale]).byKey.has(initial.node)) {
      openKey(initial.node, { resetStack: true, lens: initial.role ?? 'user' });
    }

    const onOpenEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; role?: LensId }>).detail;
      if (!detail?.key) return;
      openKey(detail.key, {
        resetStack: true,
        lens: detail.role && LENS_IDS.includes(detail.role) ? detail.role : undefined,
      });
    };

    const onPopState = () => {
      const state = readUrlState();
      if (state.node && GRAPHS[locale].nodes.some((node) => node.key === state.node)) {
        openKey(state.node, { resetStack: true, lens: state.role ?? undefined });
      } else if (!state.node) {
        setOpen(false);
      }
    };

    // Delegated clicks on any element carrying data-recipe-key. Only real
    // controls (buttons / links / explicit triggers) open the drawer, so the
    // <details data-recipe-key> container itself keeps its native toggle.
    const onDocumentClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target || typeof target.closest !== 'function') return;
      const trigger = target.closest<HTMLElement>('[data-recipe-key]');
      if (!trigger) return;
      const isControl =
        trigger.tagName === 'BUTTON' ||
        trigger.tagName === 'A' ||
        trigger.hasAttribute('data-recipe-open');
      if (!isControl) return;
      const key = trigger.getAttribute('data-recipe-key');
      if (!key) return;
      event.preventDefault();
      openKey(key, { resetStack: true });
    };

    window.addEventListener('atlas:open-recipe', onOpenEvent as EventListener);
    window.addEventListener('popstate', onPopState);
    document.addEventListener('click', onDocumentClick);
    document.documentElement.dataset.arxRecipeReady = '1';
    return () => {
      window.removeEventListener('atlas:open-recipe', onOpenEvent as EventListener);
      window.removeEventListener('popstate', onPopState);
      document.removeEventListener('click', onDocumentClick);
      delete document.documentElement.dataset.arxRecipeReady;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);

  /* Scroll lock + Escape + focus. */
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) document.body.style.paddingRight = `${scrollbarWidth}px`;
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = '';
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, close]);

  /* Reset drawer scroll on navigation. */
  useEffect(() => {
    if (open && bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [currentKey, open]);

  const incidents = useMemo(
    () => (currentKey ? incidentNeighbors(model, currentKey) : []),
    [model, currentKey],
  );
  const breadcrumb = useMemo(
    () => (currentKey ? buildBreadcrumb(model, currentKey) : []),
    [model, currentKey],
  );

  const groups = useMemo(() => {
    if (!currentNode) return [];
    const byKind = new Map<Kind, Incident[]>();
    for (const incident of incidents) {
      const list = byKind.get(incident.node.kind) ?? [];
      list.push(incident);
      byKind.set(incident.node.kind, list);
    }
    return LENS_GROUPS[role]
      .map((spec) => {
        const all = byKind.get(spec.kind) ?? [];
        const items = spec.filter ? all.filter((item) => spec.filter?.(item.node)) : all;
        return { spec, items };
      })
      .filter((group) => group.items.length > 0);
  }, [currentNode, incidents, role]);

  if (!open) return null;

  const t = recipeText;
  const nameOf = (node: GraphNode) => node.name[locale];
  const kindLabel = (kind: Kind) => t.kind[kind];
  const countLabel = (key: string) =>
    t.count[key as keyof typeof t.count] ?? key;

  const renderCountMeta = (node: GraphNode): string | null => {
    if (node.kind === 'gate') {
      const tier = node.tier && t.tier[node.tier as keyof typeof t.tier];
      return tier ?? t.tier.none;
    }
    if (node.priority) return node.priority;
    if (node.counts) {
      const preferred = ['gates', 'features', 'capabilities', 'requirements'];
      const key = preferred.find((candidate) => typeof node.counts?.[candidate] === 'number');
      if (key) return `${node.counts[key]} ${countLabel(key)}`;
    }
    return null;
  };

  const visibleCountEntries = currentNode?.counts
    ? Object.entries(currentNode.counts).filter(([, value]) => typeof value === 'number')
    : [];

  return createPortal(
    <>
      <style>{RECIPE_CSS}</style>
      <div className="arx-overlay">
        <div className="arx-backdrop" onClick={close} aria-hidden="true" />
        <aside
          className="arx-panel"
          role="dialog"
          aria-modal="true"
          aria-label={t.dialogLabel}
        >
          <header className="arx-head">
            <div className="arx-head__top">
              <button
                type="button"
                className="arx-icon-btn arx-back-btn"
                onClick={goBack}
                disabled={stack.length <= 1}
                aria-label={t.back}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M15 5l-7 7 7 7"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>{t.back}</span>
              </button>
              <button
                ref={closeRef}
                type="button"
                className="arx-icon-btn arx-close-btn"
                onClick={close}
                aria-label={t.close}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M6 6l12 12M18 6L6 18"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>

            {invalidKey || !currentNode ? (
              <div className="arx-notfound">
                <h2>{t.notFoundTitle}</h2>
                <p>{t.notFoundBody}</p>
                {invalidKey && <code className="arx-notfound__key">{invalidKey}</code>}
              </div>
            ) : (
              <>
                {breadcrumb.length > 1 && (
                  <nav className="arx-crumbs" aria-label={t.breadcrumbLabel}>
                    {breadcrumb.slice(0, -1).map((node, index, ancestors) => {
                      // The current node is rendered as the heading below, so
                      // the crumb trail contains ancestors only.
                      const isLastAncestor = index === ancestors.length - 1;
                      return (
                        <span className="arx-crumbs__item" key={node.key}>
                          {index > 0 && (
                            <svg className="arx-crumbs__sep" width="10" height="10" viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          )}
                          {isLastAncestor ? (
                            <button
                              type="button"
                              className="arx-crumbs__link arx-crumbs__link--last"
                              onClick={() => drill(node.key)}
                            >
                              {nameOf(node)}
                            </button>
                          ) : (
                            <button type="button" className="arx-crumbs__link" onClick={() => drill(node.key)}>
                              {nameOf(node)}
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </nav>
                )}

                <h2 className="arx-title" id="arx-recipe-title">
                  {nameOf(currentNode)}
                </h2>
                <p className="arx-id">
                  <span className="arx-id__label">{t.idLabel}:</span> {currentNode.id}
                </p>

                <div className="arx-badges">
                  <span
                    className="arx-badge arx-badge--kind"
                    style={{
                      color: KIND_COLORS[currentNode.kind],
                      borderColor: `${KIND_COLORS[currentNode.kind]}55`,
                      background: `${KIND_COLORS[currentNode.kind]}12`,
                    }}
                  >
                    {kindLabel(currentNode.kind)}
                  </span>
                  {currentNode.kind === 'gate' && currentNode.tier && (
                    <span className="arx-badge">
                      {t.tierLabel}: {t.tier[currentNode.tier as keyof typeof t.tier] ?? currentNode.tier}
                    </span>
                  )}
                  {currentNode.priority && (
                    <span className="arx-badge arx-badge--priority">{currentNode.priority}</span>
                  )}
                  {currentNode.releaseState === 'active' && (
                    <span className="arx-badge arx-badge--state">
                      <span className="arx-state-dot" aria-hidden="true" />
                      {dict.atlas.contractActive}
                    </span>
                  )}
                  {currentNode.platforms?.map((platform) => (
                    <span className={`arx-badge arx-badge--platform arx-badge--${platform}`} key={platform}>
                      {dict.atlas.platforms[platform as keyof typeof dict.atlas.platforms] ?? platform}
                    </span>
                  ))}
                </div>

                {currentNode.summary?.[locale] && (
                  <p className="arx-summary">{currentNode.summary[locale]}</p>
                )}
                <p className="arx-release-note">
                  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
                    <path d="M12 11v5M12 7.5v.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                  {t.releaseNote}
                </p>
              </>
            )}
          </header>

          {currentNode && (
            <div className="arx-tabs" role="tablist" aria-label={t.roleLabel}>
              {LENS_IDS.map((lens) => {
                const active = role === lens;
                return (
                  <button
                    key={lens}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`arx-tab${active ? ' is-active' : ''}`}
                    onClick={() => changeRole(lens)}
                  >
                    {t.roles[lens]}
                  </button>
                );
              })}
            </div>
          )}

          <div className="arx-body" ref={bodyRef}>
            {currentNode ? (
              <>
                <p className="arx-role-hint">{t.roleHints[role]}</p>
                {(visibleCountEntries.length > 0 || incidents.length > 0) && (
                  <section className="arx-card" aria-label={t.countsLabel}>
                    <h3 className="arx-card__title">{t.countsLabel}</h3>
                    <div className="arx-counts">
                      {visibleCountEntries.map(([key, value]) => (
                        <div className="arx-count" key={key}>
                          <strong>{value}</strong>
                          <span>{countLabel(key)}</span>
                        </div>
                      ))}
                      <div className="arx-count">
                        <strong>{incidents.length}</strong>
                        <span>{t.neighborsUnit}</span>
                      </div>
                    </div>
                  </section>
                )}

                <section className="arx-card arx-card--graph">
                  <div className="arx-card__head">
                    <h3 className="arx-card__title">{t.graphTitle}</h3>
                    <span className="arx-card__hint">{t.graphHint}</span>
                  </div>
                  <CompositionGraph
                    center={currentNode}
                    incidents={incidents}
                    locale={locale}
                    labels={{
                      more: (count) => interpolate(t.graphMore, { count }),
                      hint: t.graphHint,
                      legend: t.legendTitle,
                      edgeLabels: {
                        contains: t.edgeContains,
                        verifiedBy: t.edgeVerifiedBy,
                        visibleOn: t.edgeVisibleOn,
                        controls: t.edgeControls,
                        governs: t.edgeGoverns,
                      },
                    }}
                    onDrill={drill}
                  />
                </section>

                <section className="arx-card">
                  <h3 className="arx-card__title">{t.neighborsTitle}</h3>
                  {groups.length === 0 ? (
                    <p className="arx-empty">{t.emptyLens}</p>
                  ) : (
                    <div className="arx-groups">
                      {groups.map((group) => {
                        const groupKey = `${role}:${group.spec.kind}`;
                        const expandedGroup = Boolean(expandedGroups[groupKey]);
                        const visibleItems = expandedGroup
                          ? group.items
                          : group.items.slice(0, LIST_PAGE_SIZE);
                        const hiddenCount = group.items.length - visibleItems.length;
                        const color = KIND_COLORS[group.spec.kind];
                        return (
                          <div className="arx-group" key={groupKey}>
                            <div className="arx-group__head">
                              <span className="arx-group__dot" style={{ background: color }} />
                              <h4 className="arx-group__name">
                                {group.spec.labelKey ? t[group.spec.labelKey] : kindLabel(group.spec.kind)}
                              </h4>
                              <span className="arx-group__total">
                                {interpolate(t.groupTotal, { count: group.items.length })}
                              </span>
                            </div>
                            <ul className="arx-rows">
                              {visibleItems.map(({ node }) => {
                                const meta = renderCountMeta(node);
                                // Gate rows carry the registry description so the
                                // feature -> gate composition reads as a recipe.
                                const description =
                                  node.kind === 'gate'
                                    ? node.summary?.[locale] || node.summary?.en || ''
                                    : '';
                                return (
                                  <li key={node.key}>
                                    <button
                                      type="button"
                                      className={`arx-row${description ? ' arx-row--with-desc' : ''}`}
                                      onClick={() => drill(node.key)}
                                    >
                                      <span
                                        className="arx-row__kind"
                                        style={{
                                          color,
                                          background: `${color}12`,
                                          borderColor: `${color}33`,
                                        }}
                                      >
                                        {kindLabel(node.kind)}
                                      </span>
                                      <span className="arx-row__body">
                                        <span className="arx-row__name">{nameOf(node)}</span>
                                        {description && (
                                          <span className="arx-row__desc">{description}</span>
                                        )}
                                      </span>
                                      {meta && <span className="arx-row__meta">{meta}</span>}
                                      <svg className="arx-row__go" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                                        <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                                      </svg>
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                            {hiddenCount > 0 && (
                              <button
                                type="button"
                                className="arx-expand"
                                onClick={() =>
                                  setExpandedGroups((previous) => ({
                                    ...previous,
                                    [groupKey]: true,
                                  }))
                                }
                              >
                                {interpolate(t.showAll, { count: group.items.length })}
                              </button>
                            )}
                            {expandedGroup && group.items.length > LIST_PAGE_SIZE && (
                              <button
                                type="button"
                                className="arx-expand"
                                onClick={() =>
                                  setExpandedGroups((previous) => ({
                                    ...previous,
                                    [groupKey]: false,
                                  }))
                                }
                              >
                                {t.showLess}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                <p className="arx-footnote">{t.releaseNote}</p>
              </>
            ) : (
              <p className="arx-empty">{t.notFoundBody}</p>
            )}
          </div>
        </aside>
      </div>
    </>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Scoped styles (single-file island, pt-* tokens reused)              */
/* ------------------------------------------------------------------ */

const RECIPE_CSS = `
.arx-overlay { position: fixed; inset: 0; z-index: 1000; }
.arx-backdrop {
  position: absolute; inset: 0;
  background: rgba(38, 42, 74, 0.42);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
  animation: arx-fade 180ms var(--pt-ease);
}
.arx-panel {
  position: absolute; top: 0; right: 0;
  display: flex; flex-direction: column;
  width: min(560px, 92vw);
  height: 100vh;
  height: 100dvh;
  background: linear-gradient(180deg, #ffffff 0%, var(--pt-canvas-1) 220px);
  border-left: 1px solid var(--pt-border-hairline);
  box-shadow: var(--pt-shadow-float);
  animation: arx-slide 240ms var(--pt-ease);
}
@keyframes arx-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes arx-slide { from { transform: translateX(28px); opacity: 0.4; } to { transform: translateX(0); opacity: 1; } }

.arx-head {
  flex: 0 0 auto;
  padding: 16px 20px 14px;
  border-bottom: 1px solid var(--pt-border-hairline);
  background: rgba(255,255,255,0.92);
  backdrop-filter: blur(10px);
}
.arx-head__top { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
.arx-icon-btn {
  display: inline-flex; align-items: center; gap: 6px;
  height: 34px; padding-inline: 12px;
  border-radius: var(--pt-radius-full);
  border: 1px solid var(--pt-border-hairline);
  background: var(--pt-surface-base);
  color: var(--pt-text-secondary);
  font: inherit; font-size: 13px; font-weight: 650;
  cursor: pointer;
  transition: background var(--pt-motion-fast) var(--pt-ease), color var(--pt-motion-fast) var(--pt-ease), border-color var(--pt-motion-fast) var(--pt-ease);
}
.arx-icon-btn:hover:not(:disabled) { color: var(--pt-text-primary); border-color: var(--pt-accent); background: var(--pt-surface-subtle); }
.arx-icon-btn:disabled { opacity: 0.42; cursor: default; }
.arx-close-btn { width: 36px; padding-inline: 0; justify-content: center; }
.arx-icon-btn:focus-visible, .arx-tab:focus-visible, .arx-row:focus-visible, .arx-expand:focus-visible,
.arx-crumbs__link:focus-visible, .arx-gnode:focus-visible rect {
  outline: 2px solid var(--pt-accent); outline-offset: 2px;
}

.arx-crumbs { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-bottom: 8px; }
.arx-crumbs__item { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
.arx-crumbs__sep { color: var(--pt-text-muted); flex: 0 0 auto; }
.arx-crumbs__link {
  border: 0; background: none; padding: 2px 4px;
  font: inherit; font-size: 12px; font-weight: 650;
  color: var(--pt-accent-strong); cursor: pointer; border-radius: 6px;
  max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.arx-crumbs__link:hover { text-decoration: underline; }
.arx-crumbs__current { font-size: 12px; font-weight: 700; color: var(--pt-text-muted); max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.arx-title { margin: 0; font-size: 21px; font-weight: 800; line-height: 1.25; letter-spacing: -0.012em; color: var(--pt-text-primary); overflow-wrap: anywhere; }
.arx-id { margin: 5px 0 0; font-family: var(--pt-font-mono); font-size: 11.5px; color: var(--pt-text-muted); overflow-wrap: anywhere; }
.arx-id__label { font-family: var(--pt-font-sans); font-weight: 700; margin-right: 2px; }

.arx-badges { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.arx-badge {
  display: inline-flex; align-items: center; gap: 5px;
  height: 22px; padding-inline: 9px;
  border-radius: var(--pt-radius-full);
  background: var(--pt-surface-subtle);
  border: 1px solid var(--pt-border-hairline);
  font-size: 11.5px; font-weight: 650; color: var(--pt-text-secondary); white-space: nowrap;
}
.arx-badge--kind { font-weight: 750; }
.arx-badge--state { color: #23805f; border-color: rgba(52,168,119,0.3); background: rgba(52,168,119,0.08); }
.arx-state-dot { width: 6px; height: 6px; border-radius: 50%; background: #34a877; }
.arx-badge--ios { color: #3b6fd4; border-color: rgba(59,111,212,0.28); background: rgba(59,111,212,0.07); }
.arx-badge--android { color: #2e8b6f; border-color: rgba(46,139,111,0.28); background: rgba(46,139,111,0.07); }
.arx-badge--station { color: var(--pt-relay); border-color: rgba(118,90,162,0.28); background: rgba(118,90,162,0.07); }

.arx-summary { margin-top: 12px; font-size: 13.5px; line-height: 1.7; color: var(--pt-text-secondary); }
.arx-release-note {
  display: flex; align-items: flex-start; gap: 6px;
  margin-top: 10px; font-size: 11.5px; line-height: 1.55; color: var(--pt-text-muted);
}
.arx-release-note svg { flex: 0 0 auto; margin-top: 2px; }

.arx-tabs {
  flex: 0 0 auto;
  display: flex; gap: 3px;
  margin: 12px 20px 0; padding: 3px;
  border-radius: var(--pt-radius-full);
  background: var(--pt-surface-subtle);
  border: 1px solid var(--pt-border-hairline);
  overflow-x: auto; scrollbar-width: none;
}
.arx-tabs::-webkit-scrollbar { display: none; }
.arx-tab {
  flex: 1 0 auto; min-width: 74px;
  height: 32px; padding-inline: 12px;
  border: 0; border-radius: var(--pt-radius-full);
  background: transparent;
  font: inherit; font-size: 13px; font-weight: 650; color: var(--pt-text-secondary);
  cursor: pointer; white-space: nowrap;
  transition: background var(--pt-motion-fast) var(--pt-ease), color var(--pt-motion-fast) var(--pt-ease), box-shadow var(--pt-motion-fast) var(--pt-ease);
}
.arx-tab:hover { color: var(--pt-text-primary); }
.arx-tab.is-active {
  background: var(--pt-surface-base); color: var(--pt-accent-strong);
  box-shadow: var(--pt-shadow-soft); font-weight: 750;
}

.arx-body {
  flex: 1 1 auto; overflow-y: auto;
  padding: 16px 20px 28px;
  display: flex; flex-direction: column; gap: 14px;
  scroll-behavior: smooth;
}

.arx-card {
  padding: 15px 16px;
  border-radius: var(--pt-radius-lg);
  background: var(--pt-surface-card);
  border: 1px solid var(--pt-border-hairline);
  box-shadow: var(--pt-shadow-soft);
}
.arx-card__head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.arx-card__title {
  margin: 0 0 10px;
  font-size: 12px; font-weight: 800; letter-spacing: 0.09em; text-transform: uppercase;
  color: var(--pt-accent-strong);
}
.arx-card__head .arx-card__title { margin-bottom: 0; }
.arx-card__hint { font-size: 11.5px; color: var(--pt-text-muted); }
.arx-role-hint { margin: 0; font-size: 12.5px; line-height: 1.55; color: var(--pt-text-secondary); }

.arx-counts { display: grid; grid-template-columns: repeat(auto-fit, minmax(84px, 1fr)); gap: 8px; }
.arx-count {
  display: flex; flex-direction: column; gap: 2px;
  padding: 9px 12px; border-radius: var(--pt-radius-md);
  background: var(--pt-canvas-1); border: 1px solid var(--pt-border-hairline);
}
.arx-count strong { font-size: 19px; font-weight: 800; color: var(--pt-text-primary); font-variant-numeric: tabular-nums; line-height: 1.1; }
.arx-count span { font-size: 11.5px; color: var(--pt-text-secondary); }

.arx-card--graph { padding-bottom: 12px; }
.arx-graph__scroll {
  overflow: auto;
  max-height: clamp(340px, 47vh, 470px);
  border-radius: var(--pt-radius-md);
  background-color: var(--pt-canvas-2);
  background-image: radial-gradient(rgba(102,126,234,0.16) 1px, transparent 1.2px);
  background-size: 18px 18px;
  border: 1px solid var(--pt-border-hairline);
  -webkit-overflow-scrolling: touch;
  scrollbar-width: thin;
  scrollbar-color: rgba(102,126,234,0.35) transparent;
}
.arx-graph__scroll::-webkit-scrollbar { width: 8px; height: 8px; }
.arx-graph__scroll::-webkit-scrollbar-thumb { background: rgba(102,126,234,0.3); border-radius: 999px; }
.arx-graph__scroll::-webkit-scrollbar-track { background: transparent; }
.arx-graph__svg { display: block; }
.arx-gnode { cursor: pointer; }
.arx-gnode__rect { transition: stroke-width 140ms var(--pt-ease), fill 140ms var(--pt-ease); }
.arx-gnode:hover .arx-gnode__rect, .arx-gnode:focus-visible .arx-gnode__rect { stroke-width: 2.4; }
.arx-gnode--more { cursor: pointer; }
.arx-gnode--more:hover .arx-gnode__rect { fill: rgba(138,144,184,0.18); }
.arx-graph__toggle {
  width: 100%; margin-top: 10px; height: 34px;
  border-radius: var(--pt-radius-full);
  border: 1px solid var(--pt-border-hairline);
  background: var(--pt-surface-base);
  color: var(--pt-accent-strong); font: inherit; font-size: 12.5px; font-weight: 700;
  cursor: pointer;
}
.arx-graph__toggle:hover { background: var(--pt-surface-subtle); border-color: var(--pt-accent); }

.arx-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin-top: 11px; }
.arx-legend__item { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 600; color: var(--pt-text-secondary); }
.arx-legend__dot { width: 8px; height: 8px; border-radius: 50%; flex: 0 0 auto; }
.arx-legend__sep { width: 1px; height: 14px; background: var(--pt-border-hairline); }

.arx-groups { display: flex; flex-direction: column; gap: 16px; }
.arx-group__head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.arx-group__dot { width: 9px; height: 9px; border-radius: 50%; flex: 0 0 auto; }
.arx-group__name { margin: 0; font-size: 13.5px; font-weight: 750; color: var(--pt-text-primary); }
.arx-group__total {
  margin-left: auto; font-size: 11px; font-weight: 700; color: var(--pt-text-muted);
  font-variant-numeric: tabular-nums;
}
.arx-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.arx-row {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center; gap: 10px; width: 100%;
  padding: 9px 10px;
  border-radius: var(--pt-radius-md);
  background: var(--pt-canvas-1);
  border: 1px solid transparent;
  font: inherit; text-align: left; cursor: pointer;
  transition: background var(--pt-motion-fast) var(--pt-ease), border-color var(--pt-motion-fast) var(--pt-ease), transform var(--pt-motion-fast) var(--pt-ease);
}
.arx-row:hover { background: var(--pt-surface-base); border-color: var(--pt-border-hairline); transform: translateY(-1px); }
.arx-row__kind {
  display: inline-flex; align-items: center;
  height: 21px; padding-inline: 8px;
  border-radius: var(--pt-radius-full); border: 1px solid;
  font-size: 10.5px; font-weight: 750; white-space: nowrap;
}
.arx-row__body { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.arx-row__name {
  min-width: 0; font-size: 13.5px; font-weight: 650; color: var(--pt-text-primary); line-height: 1.4;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.arx-row__desc {
  min-width: 0; font-size: 11.5px; line-height: 1.5; color: var(--pt-text-muted);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.arx-row__meta { font-size: 11px; font-weight: 600; color: var(--pt-text-muted); white-space: nowrap; font-variant-numeric: tabular-nums; align-self: start; margin-top: 2px; }
.arx-row__go { color: var(--pt-text-muted); flex: 0 0 auto; }
.arx-row:hover .arx-row__go { color: var(--pt-accent); }
.arx-expand {
  margin-top: 8px; width: 100%; height: 32px;
  border: 1px dashed var(--pt-border-hairline); border-radius: var(--pt-radius-md);
  background: transparent; color: var(--pt-accent-strong);
  font: inherit; font-size: 12.5px; font-weight: 700; cursor: pointer;
}
.arx-expand:hover { background: var(--pt-surface-subtle); border-color: var(--pt-accent); }

.arx-empty {
  padding: 18px 16px; border-radius: var(--pt-radius-md);
  border: 1px dashed var(--pt-border-hairline);
  background: var(--pt-surface-subtle);
  color: var(--pt-text-secondary); font-size: 13px; text-align: center;
}
.arx-footnote { font-size: 11.5px; line-height: 1.6; color: var(--pt-text-muted); padding: 0 4px; }
.arx-notfound h2 { font-size: 18px; margin-bottom: 8px; }
.arx-notfound p { color: var(--pt-text-secondary); font-size: 13.5px; }
.arx-notfound__key { display: inline-block; margin-top: 10px; padding: 4px 10px; border-radius: 8px; background: var(--pt-surface-subtle); font-family: var(--pt-font-mono); font-size: 12px; }

@media (max-width: 1023px) {
  .arx-panel { width: 100vw; }
}
@media (max-width: 560px) {
  .arx-head { padding: 14px 16px 12px; }
  .arx-tabs { margin-inline: 16px; }
  .arx-body { padding: 14px 16px 26px; }
  .arx-title { font-size: 19px; }
  .arx-row { grid-template-columns: auto minmax(0, 1fr) auto; }
  .arx-row__meta { display: none; }
  .arx-graph__scroll { max-height: 54vh; }
}
@media (prefers-reduced-motion: reduce) {
  .arx-backdrop, .arx-panel { animation: none; }
  .arx-row, .arx-icon-btn, .arx-tab, .arx-gnode__rect { transition: none; }
}
`;
