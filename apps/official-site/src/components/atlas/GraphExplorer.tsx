import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import './GraphExplorer.css';
import { getDict, type Locale } from '../../i18n';
import {
  GRAPHS,
  buildIndex,
  buildView,
  computeLayout,
  fitTransform,
  neighborSet,
  relaxPositions,
  searchNodes,
  drillRequestForKey,
  EDGE_STYLE,
  EDGE_TYPES,
  KIND_COLORS,
  ORPHAN_COLOR,
  TAXONOMY_CLASSES,
  UNITS,
  resolveUnitBom,
  measureNodeLabel,
  type BuiltGraph,
  type EdgeType,
  type GraphIndex,
  type GraphNode,
  type Point,
  type TaxonomyClassId,
  type UnitId,
  type ViewNode,
  type ViewRequest,
} from './graph-explorer.model';

function interpolate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key) =>
    key in vars ? String(vars[key]) : match,
  );
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2.4;

interface GraphExplorerProps {
  locale: Locale;
}

interface DragState {
  mode: 'pan' | 'node' | 'pinch';
  pointerId: number;
  key?: string;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  moved: boolean;
  pointers: Map<number, Point>;
  pinchDistance: number;
  pinchK: number;
}

export default function GraphExplorer({ locale }: GraphExplorerProps) {
  const dict = getDict(locale);
  const t = dict.atlas.graph;

  const index: GraphIndex = useMemo(() => buildIndex(GRAPHS[locale]), [locale]);

  /* Navigation stack -------------------------------------------------- */
  const [stack, setStack] = useState<ViewRequest[]>([{ type: 'units' }]);
  const request = stack[stack.length - 1] ?? { type: 'units' };

  /* Primary lens: product unit composition vs role taxonomy. */
  const [lens, setLens] = useState<'unit' | 'class'>('unit');
  const [bomOpenClass, setBomOpenClass] = useState<string | null>(null);

  const pushRequest = useCallback((next: ViewRequest) => {
    setStack((previous) => {
      const current = previous[previous.length - 1];
      if (
        current &&
        current.type === next.type &&
        current.key === next.key &&
        current.classId === next.classId &&
        current.depth === next.depth &&
        Boolean(current.expanded) === Boolean(next.expanded)
      ) {
        return previous;
      }
      return [...previous, next];
    });
  }, []);

  const goBack = useCallback(() => {
    setStack((previous) => (previous.length > 1 ? previous.slice(0, -1) : previous));
  }, []);

  const built: BuiltGraph = useMemo(() => buildView(index, request), [index, request]);
  const layout = useMemo(() => computeLayout(index, built, { locale }), [index, built, locale]);

  const labelMetrics = useMemo(() => {
    const map = new Map<string, ReturnType<typeof measureNodeLabel>>();
    for (const viewNode of built.nodes) {
      map.set(viewNode.key, measureNodeLabel(viewNode, index.byKey.get(viewNode.key), locale));
    }
    return map;
  }, [built.nodes, index, locale]);

  const [positions, setPositions] = useState<Record<string, Point>>(layout);
  useEffect(() => {
    setPositions(layout);
  }, [layout]);

  /* Viewport measurement --------------------------------------------- */
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = wrapRef.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  /* Camera transform -------------------------------------------------- */
  const [camera, setCamera] = useState<{ k: number; x: number; y: number }>({ k: 1, x: 0, y: 0 });
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  const fitCamera = useCallback(() => {
    if (size.width <= 0 || size.height <= 0) return;
    setCamera(fitTransform(layout, built.nodes, size.width, size.height, size.width < 640 ? 36 : 84));
  }, [layout, built.nodes, size.width, size.height]);

  useEffect(() => {
    fitCamera();
  }, [fitCamera]);

  const zoomAt = useCallback((factor: number, centerX?: number, centerY?: number) => {
    setCamera((current) => {
      const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.k * factor));
      const px = centerX ?? size.width / 2;
      const py = centerY ?? size.height / 2;
      const worldX = (px - current.x) / current.k;
      const worldY = (py - current.y) / current.k;
      return { k, x: px - worldX * k, y: py - worldY * k };
    });
  }, [size.width, size.height]);

  /* Focus targeting (search / orphan locate) -------------------------- */
  const [focusTarget, setFocusTarget] = useState<{ key: string; nonce: number } | null>(null);

  useEffect(() => {
    if (!focusTarget || size.width <= 0) return;
    const point = layout[focusTarget.key];
    if (!point) return;
    const k = Math.max(0.9, Math.min(1.5, cameraRef.current.k * 1.15));
    setCamera({
      k,
      x: size.width / 2 - point.x * k,
      y: size.height / 2 - point.y * k,
    });
  }, [focusTarget, layout, size.width, size.height]);

  /* Hover / selection highlight -------------------------------------- */
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const activeKey = hoverKey;
  const highlight = useMemo(
    () => (activeKey ? neighborSet(built, activeKey) : null),
    [built, activeKey],
  );

  /* Edge visibility --------------------------------------------------- */
  const [edgeVisible, setEdgeVisible] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(EDGE_TYPES.map((type) => [type, true])),
  );
  const [referenceMode, setReferenceMode] = useState(true);

  const isEdgeOn = useCallback(
    (type: string) => edgeVisible[type] !== false && (referenceMode || type === 'contains'),
    [edgeVisible, referenceMode],
  );

  const toggleEdgeType = useCallback((type: EdgeType) => {
    setEdgeVisible((previous) => {
      const next = { ...previous, [type]: previous[type] === false };
      if (type !== 'contains' && next[type]) setReferenceMode(true);
      return next;
    });
  }, []);

  /* Search linked to the shared [data-atlas-search] input ------------- */
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeMatch, setActiveMatch] = useState(0);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  const matches = useMemo(() => searchNodes(index, query, locale, 12), [index, query, locale]);
  const matchNodes = useMemo<GraphNode[]>(
    () =>
      matches
        .map((match) => index.byKey.get(match.key))
        .filter((node): node is GraphNode => Boolean(node)),
    [matches, index],
  );

  const openRecipe = useCallback((key: string) => {
    window.dispatchEvent(new CustomEvent('atlas:open-recipe', { detail: { key } }));
  }, []);

  const locateKey = useCallback(
    (key: string) => {
      const node = index.byKey.get(key);
      if (!node) return;
      if (node.kind === 'app' || node.kind === 'root') {
        pushRequest({ type: 'city' });
      } else {
        pushRequest(drillRequestForKey(index, key));
      }
      setFocusTarget({ key, nonce: Date.now() });
      setSearchOpen(false);
      const input = searchInputRef.current;
      if (input) {
        input.value = node.name[locale] ?? node.name.en;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    },
    [index, locale, pushRequest],
  );

  useEffect(() => {
    const input = document.querySelector<HTMLInputElement>('[data-atlas-search]');
    if (!input) return;
    searchInputRef.current = input;
    const onInput = () => {
      setQuery(input.value);
      setSearchOpen(true);
      setActiveMatch(0);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Enter') {
        const currentMatches = searchNodes(index, input.value, locale, 12);
        if (currentMatches[0]) locateKey(currentMatches[0].key);
      }
    };
    input.addEventListener('input', onInput);
    input.addEventListener('keydown', onKeyDown);
    return () => {
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKeyDown);
    };
  }, [index, locale, locateKey]);

  useEffect(() => {
    if (!query.trim()) {
      setAnchorRect(null);
      return;
    }
    const input = searchInputRef.current ?? document.querySelector<HTMLInputElement>('[data-atlas-search]');
    if (!input) return;
    const measure = () => setAnchorRect(input.getBoundingClientRect());
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [query, searchOpen]);

  useEffect(() => {
    setActiveMatch(0);
  }, [query]);

  const locateOrphan = useCallback(
    (key: string) => {
      pushRequest({ type: 'focus', key, expanded: false });
      setFocusTarget({ key, nonce: Date.now() });
    },
    [pushRequest],
  );

  /** The canonical search input lives in the shared view bar; this button
   *  scrolls to and focuses it so search is reachable from inside the card
   *  (especially on touch layouts where the bar is above the canvas). */
  const focusSharedSearch = useCallback(() => {
    const input = searchInputRef.current ?? document.querySelector<HTMLInputElement>('[data-atlas-search]');
    if (!input) return;
    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => input.focus(), 260);
  }, []);

  /* Node activation --------------------------------------------------- */
  const dragState = useRef<DragState | null>(null);
  const suppressClick = useRef(false);

  const activateNode = useCallback(
    (key: string) => {
      if (suppressClick.current) {
        suppressClick.current = false;
        return;
      }
      if (key.startsWith('agg:')) {
        setStack((previous) => {
          const current = previous[previous.length - 1];
          if (!current) return previous;
          return [...previous.slice(0, -1), { ...current, expanded: true }];
        });
        return;
      }
      const node = index.byKey.get(key);
      if (!node) return;
      switch (node.kind) {
        case 'root':
          pushRequest({ type: 'units' });
          break;
        case 'taxonomyClass':
          setLens('class');
          pushRequest({ type: 'class', classId: node.classId as TaxonomyClassId });
          break;
        case 'app': {
          const unit = UNITS.find((u) => u.appKey === key);
          if (unit) {
            setLens('unit');
            setBomOpenClass(null);
            pushRequest({ type: 'unit', unitId: unit.id as UnitId });
          } else {
            openRecipe(key);
          }
          break;
        }
        case 'domain':
          pushRequest({ type: 'domain', key, depth: 2 });
          break;
        case 'capability':
          pushRequest({ type: 'capability', key });
          break;
        case 'feature':
          pushRequest({ type: 'feature', key });
          break;
        case 'gate':
        case 'requirement':
        case 'surface':
        case 'action':
        case 'module':
          openRecipe(key);
          break;
        default:
          break;
      }
    },
    [index, openRecipe, pushRequest],
  );

  /* Pointer interactions: pan, node drag, pinch ----------------------- */
  const pointFromEvent = useCallback((clientX: number, clientY: number): Point => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const cam = cameraRef.current;
    return {
      x: (clientX - rect.left - cam.x) / cam.k,
      y: (clientY - rect.top - cam.y) / cam.k,
    };
  }, []);

  const onSvgPointerDown = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      const target = event.target as Element | null;
      const nodeGroup = target?.closest?.('[data-ge-node]') as SVGGElement | null;
      const pointers = new Map<number, Point>();
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (nodeGroup && nodeGroup.dataset.geKey) {
        const key = nodeGroup.dataset.geKey;
        const world = pointFromEvent(event.clientX, event.clientY);
        const current = positions[key] ?? layout[key] ?? { x: 0, y: 0 };
        dragState.current = {
          mode: 'node',
          pointerId: event.pointerId,
          key,
          startX: world.x,
          startY: world.y,
          originX: current.x,
          originY: current.y,
          moved: false,
          pointers,
          pinchDistance: 0,
          pinchK: 1,
        };
      } else {
        dragState.current = {
          mode: 'pan',
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          originX: cameraRef.current.x,
          originY: cameraRef.current.y,
          moved: false,
          pointers,
          pinchDistance: 0,
          pinchK: 1,
        };
      }
      try {
        svgRef.current?.setPointerCapture(event.pointerId);
      } catch {
        /* pointer capture is best-effort */
      }
    },
    [layout, pointFromEvent, positions],
  );

  const onSvgPointerMove = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      const drag = dragState.current;
      if (!drag) return;
      drag.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (drag.pointers.size >= 2) {
        const [a, b] = [...drag.pointers.values()];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        if (drag.pinchDistance === 0) {
          drag.pinchDistance = distance;
          drag.pinchK = cameraRef.current.k;
          drag.mode = 'pinch';
        } else if (distance > 0) {
          const ratio = distance / drag.pinchDistance;
          const midX = (a.x + b.x) / 2;
          const midY = (a.y + b.y) / 2;
          const rect = svgRef.current?.getBoundingClientRect();
          const px = midX - (rect?.left ?? 0);
          const py = midY - (rect?.top ?? 0);
          setCamera((current) => {
            const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, drag.pinchK * ratio));
            const worldX = (px - current.x) / current.k;
            const worldY = (py - current.y) / current.k;
            return { k, x: px - worldX * k, y: py - worldY * k };
          });
        }
        return;
      }

      if (drag.mode === 'pan') {
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        setCamera((current) => ({ ...current, x: drag.originX + dx, y: drag.originY + dy }));
      } else if (drag.mode === 'node' && drag.key) {
        const world = pointFromEvent(event.clientX, event.clientY);
        const dx = world.x - drag.startX;
        const dy = world.y - drag.startY;
        if (Math.abs(dx) + Math.abs(dy) > 0.02) drag.moved = true;
        setPositions((previous) => ({
          ...previous,
          [drag.key!]: { x: drag.originX + dx, y: drag.originY + dy },
        }));
      }
    },
    [pointFromEvent],
  );

  const endPointer = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      const drag = dragState.current;
      if (!drag) return;
      drag.pointers.delete(event.pointerId);
      if (drag.mode === 'node' && drag.key && drag.moved) {
        suppressClick.current = true;
        const relaxed = relaxPositions(built, positions);
        setPositions(relaxed);
      }
      if (drag.pointers.size === 0) {
        dragState.current = null;
      } else {
        drag.mode = 'pan';
        const remaining = [...drag.pointers.values()][0];
        drag.startX = remaining.x;
        drag.startY = remaining.y;
        drag.originX = cameraRef.current.x;
        drag.originY = cameraRef.current.y;
      }
    },
    [built, positions],
  );

  /* Non-passive wheel zoom so the page does not scroll while over canvas */
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * 0.0014);
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      setCamera((current) => {
        const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.k * factor));
        const worldX = (px - current.x) / current.k;
        const worldY = (py - current.y) / current.k;
        return { k, x: px - worldX * k, y: py - worldY * k };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  /* Expand current drill depth ---------------------------------------- */
  const expandOneLevel = useCallback(() => {
    setStack((previous) => {
      const current = previous[previous.length - 1];
      if (!current) return previous;
      if (current.type === 'domain') {
        const depth = current.depth ?? 2;
        if (depth < 3) return [...previous.slice(0, -1), { ...current, depth: (depth + 1) as 2 | 3 }];
        return previous;
      }
      if (current.type === 'capability' && !current.expanded) {
        return [...previous.slice(0, -1), { ...current, expanded: true }];
      }
      if ((current.type === 'feature' || current.type === 'focus') && !current.expanded) {
        return [...previous.slice(0, -1), { ...current, expanded: true }];
      }
      return previous;
    });
  }, []);

  const canExpand = useMemo(() => {
    if (request.type === 'domain') return (request.depth ?? 2) < 3;
    if (request.type === 'capability') return !request.expanded;
    if (request.type === 'feature' || request.type === 'focus') return !request.expanded && built.hiddenCount > 0;
    return false;
  }, [request, built.hiddenCount]);

  /* Breadcrumb -------------------------------------------------------- */
  const crumbs = built.trail
    .map((key) => index.byKey.get(key))
    .filter((node): node is NonNullable<typeof node> => Boolean(node));

  const crumbRequest = (key: string): ViewRequest => {
    const node = index.byKey.get(key);
    if (!node) return { type: 'units' };
    if (node.kind === 'root') return { type: 'units' };
    if (node.kind === 'taxonomyClass') return { type: 'class', classId: node.classId as TaxonomyClassId };
    if (node.kind === 'app') {
      const unit = UNITS.find((u) => u.appKey === key);
      return unit ? { type: 'unit', unitId: unit.id as UnitId } : { type: 'units' };
    }
    if (node.kind === 'domain') return { type: 'domain', key, depth: 2 };
    if (node.kind === 'capability') return { type: 'capability', key };
    if (node.kind === 'feature') return { type: 'feature', key };
    return { type: 'focus', key };
  };

  /* Focus card (hovered node, else view center) ----------------------- */
  const inspectKey = hoverKey ?? built.centerKey;
  const inspectNode = index.byKey.get(inspectKey) ?? index.byKey.get(built.centerKey);

  /* Render helpers ---------------------------------------------------- */
  const kindLabel = (kind: string) =>
    t.kinds[kind as keyof typeof t.kinds] ?? kind;

  const labelMetricsFor = (viewNode: ViewNode) =>
    labelMetrics.get(viewNode.key) ?? measureNodeLabel(viewNode, index.byKey.get(viewNode.key), locale);

  const radiusByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const node of built.nodes) map.set(node.key, node.radius);
    return map;
  }, [built.nodes]);

  const visibleEdges = built.edges.filter((edge) => isEdgeOn(edge.type));
  const markerColors = useMemo(
    () => [...new Set(visibleEdges.map((edge) => EDGE_STYLE[edge.type]?.color ?? EDGE_STYLE.contains.color))],
    [visibleEdges],
  );

  const classCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const node of index.data.nodes) {
      if (node.taxonomyClass) counts[node.taxonomyClass] = (counts[node.taxonomyClass] ?? 0) + 1;
    }
    return counts;
  }, [index]);

  const classButtons = TAXONOMY_CLASSES.map((meta) => ({
    id: meta.id,
    label: t.classes[meta.id],
    count: classCounts[meta.id] ?? 0,
  }));

  const taxonomyActive = request.type === 'taxonomy';
  const activeClassId = request.type === 'class' ? request.classId : undefined;

  const gotoClass = useCallback((classId?: TaxonomyClassId) => {
    setLens('class');
    if (!classId) pushRequest({ type: 'taxonomy' });
    else pushRequest({ type: 'class', classId });
  }, [pushRequest]);

  const unitBomTotals = useMemo(() => {
    const map: Record<string, number> = {};
    for (const unit of UNITS) map[unit.id] = resolveUnitBom(index, unit.id)?.total ?? 0;
    return map;
  }, [index]);

  const activeUnitId = request.type === 'unit' ? request.unitId : undefined;
  const unitBom = useMemo(
    () => (request.type === 'unit' && request.unitId ? resolveUnitBom(index, request.unitId) : null),
    [index, request],
  );

  const gotoUnits = useCallback(() => {
    setLens('unit');
    setBomOpenClass(null);
    pushRequest({ type: 'units' });
  }, [pushRequest]);

  const gotoUnit = useCallback((unitId: UnitId) => {
    setLens('unit');
    setBomOpenClass(null);
    pushRequest({ type: 'unit', unitId });
  }, [pushRequest]);

  const switchLens = useCallback((next: 'unit' | 'class') => {
    setLens(next);
    setBomOpenClass(null);
    if (next === 'unit') pushRequest({ type: 'units' });
    else pushRequest({ type: 'taxonomy' });
  }, [pushRequest]);

  const locateBomMember = useCallback((key: string) => {
    pushRequest({ type: 'focus', key, expanded: false });
    setFocusTarget({ key, nonce: Date.now() });
  }, [pushRequest]);

  const isOrphanView = request.type === 'focus' && index.orphanSet.has(request.key ?? '');
  const orphanNodes = index.orphanKeys
    .map((key) => index.byKey.get(key))
    .filter((node): node is NonNullable<typeof node> => Boolean(node));

  const onNodeKeyDown = (event: ReactKeyboardEvent<SVGGElement>, key: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activateNode(key);
    }
  };

  const searchPopover =
    searchOpen && query.trim().length > 0 && anchorRect
      ? createPortal(
          <div
            className="ge-search-pop"
            style={{ top: anchorRect.bottom + 8, left: anchorRect.left, width: Math.max(anchorRect.width, 320) }}
            role="listbox"
          >
            {matchNodes.length === 0 ? (
              <p className="ge-search-pop__empty">{t.searchNoMatch}</p>
            ) : (
              <>
                <p className="ge-search-pop__count">
                  {interpolate(t.searchMatches, { count: matchNodes.length })}
                </p>
                {matchNodes.map((node, i) => (
                  <button
                    type="button"
                    key={node.key}
                    role="option"
                    aria-selected={i === activeMatch}
                    className={`ge-search-pop__item${i === activeMatch ? ' is-active' : ''}`}
                    onMouseEnter={() => setActiveMatch(i)}
                    onClick={() => locateKey(node.key)}
                  >
                    <span className="ge-search-pop__dot" style={{ background: KIND_COLORS[node.kind] }} />
                    <span className="ge-search-pop__name">{node.name[locale]}</span>
                    <span className="ge-search-pop__kind">{kindLabel(node.kind)}</span>
                  </button>
                ))}
                <p className="ge-search-pop__hint">{t.searchHint}</p>
              </>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="ge" data-ge-root>
      <div className="ge__topbar">
        <div className="ge-crumbs" aria-label="Breadcrumb">
          <button
            type="button"
            className="ge-icon-btn ge-back"
            onClick={goBack}
            disabled={stack.length <= 1}
            aria-label={t.back}
            title={t.back}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{t.back}</span>
          </button>
          <ol className="ge-crumbs__list">
            {crumbs.map((node, index) => {
              const isLast = index === crumbs.length - 1;
              return (
                <li className="ge-crumbs__item" key={node.key}>
                  {index > 0 && (
                    <svg className="ge-crumbs__sep" width="10" height="10" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                  {isLast ? (
                    <span className="ge-crumbs__current">{node.name[locale]}</span>
                  ) : (
                    <button type="button" className="ge-crumbs__link" onClick={() => pushRequest(crumbRequest(node.key))}>
                      {node.name[locale]}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        <button
          type="button"
          className="ge-icon-btn ge-search-jump"
          onClick={focusSharedSearch}
          aria-label={t.searchAria}
          title={t.searchAria}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="m20 20-3.5-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>

        <button
          type="button"
          className={`ge-expand${canExpand ? '' : ' is-disabled'}`}
          onClick={expandOneLevel}
          disabled={!canExpand}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
          {t.expandOne}
        </button>

        <div className="ge__navrow">
          <div className="ge-lens" role="tablist" aria-label={t.lensLabel}>
            <button
              type="button"
              role="tab"
              aria-selected={lens === 'unit'}
              className={`ge-lens__btn${lens === 'unit' ? ' is-active' : ''}`}
              onClick={() => switchLens('unit')}
            >
              {t.lensUnit}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={lens === 'class'}
              className={`ge-lens__btn${lens === 'class' ? ' is-active' : ''}`}
              onClick={() => switchLens('class')}
            >
              {t.lensClass}
            </button>
          </div>

          {lens === 'unit' ? (
            <div className="ge-levels ge-units" role="group" aria-label={t.unitNavLabel}>
              <button
                type="button"
                className={`ge-level${request.type === 'units' ? ' is-active' : ''}`}
                aria-pressed={request.type === 'units'}
                onClick={gotoUnits}
              >
                {t.unitOverview}
              </button>
              {UNITS.map((unit) => (
                <button
                  type="button"
                  key={unit.id}
                  className={`ge-level ge-class${activeUnitId === unit.id ? ' is-active' : ''}`}
                  aria-pressed={activeUnitId === unit.id}
                  onClick={() => gotoUnit(unit.id)}
                >
                  <span className="ge-class__label">{unit.name[locale]}</span>
                  <span className="ge-class__count">{unitBomTotals[unit.id] ?? 0}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="ge-levels ge-classes" role="group" aria-label={t.classNavLabel}>
              <button
                type="button"
                className={`ge-level${taxonomyActive ? ' is-active' : ''}`}
                aria-pressed={taxonomyActive}
                onClick={() => gotoClass()}
              >
                {t.classOverview}
              </button>
              {classButtons.map(({ id, label, count }) => (
                <button
                  type="button"
                  key={id}
                  className={`ge-level ge-class${activeClassId === id ? ' is-active' : ''}`}
                  aria-pressed={activeClassId === id}
                  onClick={() => gotoClass(id)}
                >
                  <span className="ge-class__label">{label}</span>
                  <span className="ge-class__count">{count}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="ge__body">
        <div className="ge-canvas" ref={wrapRef}>
          <svg
            ref={svgRef}
            className="ge-svg"
            width={size.width}
            height={size.height}
            onPointerDown={onSvgPointerDown}
            onPointerMove={onSvgPointerMove}
            onPointerUp={endPointer}
            onPointerCancel={endPointer}
            data-ge-ready="1"
            role="img"
            aria-label={t.hint}
          >
            <defs>
              {markerColors.map((color) => (
                <marker
                  key={color}
                  id={`ge-arrow-${color.replace('#', '')}`}
                  viewBox="0 0 10 10"
                  refX="8.2"
                  refY="5"
                  markerWidth="6.5"
                  markerHeight="6.5"
                  orient="auto-start-reverse"
                >
                  <path d="M0 0 L10 5 L0 10 z" fill={color} />
                </marker>
              ))}
              <radialGradient id="ge-vignette" cx="50%" cy="42%" r="75%">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="62%" stopColor="#f6f8fe" />
                <stop offset="100%" stopColor="#eceffa" />
              </radialGradient>
              <radialGradient id="ge-root-grad" cx="38%" cy="32%" r="78%">
                <stop offset="0%" stopColor="#8b97f2" />
                <stop offset="55%" stopColor="#667eea" />
                <stop offset="100%" stopColor="#5568d6" />
              </radialGradient>
              <pattern id="ge-grid" width="28" height="28" patternUnits="userSpaceOnUse">
                <circle cx="1.4" cy="1.4" r="1.2" fill="rgba(102,126,234,0.12)" />
              </pattern>
            </defs>
            <rect x={0} y={0} width={size.width} height={size.height} fill="url(#ge-vignette)" />
            <rect x={0} y={0} width={size.width} height={size.height} fill="url(#ge-grid)" />

            <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.k})`}>
              <g className="ge-edges">
                {visibleEdges.map((edge) => {
                  const a = positions[edge.from] ?? layout[edge.from];
                  const b = positions[edge.to] ?? layout[edge.to];
                  if (!a || !b) return null;
                  const style = EDGE_STYLE[edge.type] ?? EDGE_STYLE.contains;
                  const ra = radiusByKey.get(edge.from) ?? 14;
                  const rb = radiusByKey.get(edge.to) ?? 14;
                  const dx = b.x - a.x;
                  const dy = b.y - a.y;
                  const distance = Math.hypot(dx, dy) || 1;
                  const ux = dx / distance;
                  const uy = dy / distance;
                  const x1 = a.x + ux * (ra + 2);
                  const y1 = a.y + uy * (ra + 2);
                  const x2 = b.x - ux * (rb + 8);
                  const y2 = b.y - uy * (rb + 8);
                  const incident = !activeKey || edge.from === activeKey || edge.to === activeKey;
                  const dimmed = Boolean(activeKey) && !incident;
                  return (
                    <line
                      key={edge.id}
                      className={`ge-edge${dimmed ? ' is-dim' : ''}${edge.virtual ? ' is-virtual' : ''}`}
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={style.color}
                      strokeWidth={activeKey && incident ? 2 : 1.4}
                      strokeOpacity={dimmed ? 0.08 : activeKey && incident ? 0.9 : 0.5}
                      strokeDasharray={style.dashed || edge.virtual ? '5 4' : undefined}
                      markerEnd={`url(#ge-arrow-${style.color.replace('#', '')})`}
                    >
                      <title>{kindLabel(edge.type)}</title>
                    </line>
                  );
                })}
              </g>

              <g className="ge-nodes">
                {built.nodes.map((viewNode) => {
                  const point = positions[viewNode.key] ?? layout[viewNode.key];
                  if (!point) return null;
                  const node = index.byKey.get(viewNode.key);
                  const classColor =
                    viewNode.kind === 'taxonomyClass' && node?.classId
                      ? TAXONOMY_CLASSES.find((c) => c.id === node.classId)?.color
                      : undefined;
                  const color =
                    viewNode.kind === 'aggregate'
                      ? '#dd8f27'
                      : viewNode.orphan
                        ? ORPHAN_COLOR
                        : classColor ?? KIND_COLORS[viewNode.kind as keyof typeof KIND_COLORS] ?? '#5f74e6';
                  const label = labelMetricsFor(viewNode);
                  const lines = label.lines;
                  const fontSize = label.fontSize;
                  const dimmed = Boolean(highlight && !highlight.has(viewNode.key));
                  const isActive = activeKey === viewNode.key;
                  const isCenter = viewNode.role === 'center';
                  const isAggregate = viewNode.kind === 'aggregate';
                  // Hubs/centers are solid; regular nodes are pale tints.
                  const isSolid = viewNode.kind === 'root' || viewNode.kind === 'taxonomyClass' || isCenter;
                  // Labels sit below the node on the canvas, so they are always
                  // dark on the light ground; only the aggregate count is tinted.
                  const labelFill = '#282c4e';
                  const firstBaseline = viewNode.radius + 18;
                  return (
                    <g
                      key={viewNode.key}
                      data-ge-node={viewNode.key}
                      data-ge-key={viewNode.key}
                      className={`ge-node${dimmed ? ' is-dim' : ''}${isActive ? ' is-active' : ''}${
                        isCenter ? ' ge-node--center' : ''
                      }${viewNode.orphan ? ' ge-node--orphan' : ''}${isAggregate ? ' ge-node--aggregate' : ''}`}
                      transform={`translate(${point.x} ${point.y})`}
                      role={isAggregate ? 'button' : 'button'}
                      tabIndex={0}
                      aria-label={node ? `${kindLabel(node.kind)}: ${node.name[locale]}` : viewNode.label}
                      onClick={() => activateNode(viewNode.key)}
                      onKeyDown={(event) => onNodeKeyDown(event, viewNode.key)}
                      onPointerEnter={() => setHoverKey(viewNode.key)}
                      onPointerLeave={() => setHoverKey((current) => (current === viewNode.key ? null : current))}
                    >
                      {!isAggregate && <circle className="ge-node__halo" r={viewNode.radius + 8} fill={color} opacity={isCenter ? 0.12 : 0.07} />}
                      {viewNode.orphan && (
                        <circle className="ge-node__warn" r={viewNode.radius + 5} fill="none" stroke={ORPHAN_COLOR} strokeWidth={1.6} strokeDasharray="4 4" />
                      )}
                      <circle
                        className="ge-node__body"
                        r={viewNode.radius}
                        fill={
                          isAggregate
                            ? 'rgba(221,143,39,0.14)'
                            : viewNode.kind === 'root'
                              ? 'url(#ge-root-grad)'
                              : isSolid
                                ? color
                                : `${color}24`
                        }
                        fillOpacity={1}
                        stroke={
                          isAggregate
                            ? '#dd8f27'
                            : isSolid
                              ? 'rgba(255,255,255,0.78)'
                              : color
                        }
                        strokeWidth={isCenter ? 2 : 1.5}
                        strokeDasharray={isAggregate ? '4 3' : undefined}
                      />
                      {!isAggregate && (
                        <circle cx={-viewNode.radius * 0.28} cy={-viewNode.radius * 0.3} r={viewNode.radius * 0.42} fill="#ffffff" opacity={0.12} />
                      )}
                      {isAggregate ? (
                        <text className="ge-node__agg-label" textAnchor="middle" dominantBaseline="central" fontSize={11} fontWeight={800} fill="#b96f16">
                          +{viewNode.aggCount ?? viewNode.weight}
                        </text>
                      ) : (
                        <text
                          className="ge-node__label"
                          textAnchor="middle"
                          fontSize={fontSize}
                          fontWeight={isCenter ? 800 : 650}
                          fill={labelFill}
                        >
                          {lines.map((line, lineIndex) => (
                            <tspan key={lineIndex} x={0} y={firstBaseline + lineIndex * 15}>
                              {line}
                            </tspan>
                          ))}
                        </text>
                      )}
                      {node && (
                        <title>
                          {`${kindLabel(node.kind)} · ${node.name.en} / ${node.name.zh}`}
                        </title>
                      )}
                    </g>
                  );
                })}
              </g>
            </g>
          </svg>

          {built.emptyClass && (
            <div className="ge-empty-class" role="status">
              <h4>{t.emptyClassTitle}</h4>
              <p>{t.emptyClassBody}</p>
            </div>
          )}

          <div className="ge-zoom" role="group" aria-label={t.fit}>
            <button type="button" onClick={() => zoomAt(1.25)} aria-label={t.zoomIn} title={t.zoomIn}>
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
            </button>
            <button type="button" onClick={() => zoomAt(0.8)} aria-label={t.zoomOut} title={t.zoomOut}>
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
            </button>
            <button type="button" onClick={fitCamera} aria-label={t.fit} title={t.fit}>
              <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 9V5a1 1 0 0 1 1-1h4M20 9V5a1 1 0 0 0-1-1h-4M4 15v4a1 1 0 0 0 1 1h4M20 15v4a1 1 0 0 1-1 1h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          <p className="ge-hint ge-hint--desktop">{t.hint}</p>
          <p className="ge-hint ge-hint--mobile">{t.hintTouch}</p>

          <div className="ge-stats" aria-live="polite">
            <span>{interpolate(t.nodeCount, { count: built.nodes.filter((n) => n.kind !== 'aggregate').length })}</span>
            <span aria-hidden="true">·</span>
            <span>{interpolate(t.edgeCount, { count: visibleEdges.length })}</span>
          </div>
        </div>

        <aside className="ge-rail">
          <section className="ge-card ge-focus">
            <header className="ge-card__head">
              <span
                className="ge-kind-badge"
                style={{
                  color: inspectNode ? KIND_COLORS[inspectNode.kind] : '#5568d6',
                  borderColor: inspectNode ? `${KIND_COLORS[inspectNode.kind]}66` : 'rgba(102,126,234,0.3)',
                  background: inspectNode ? `${KIND_COLORS[inspectNode.kind]}1f` : 'rgba(102,126,234,0.08)',
                }}
              >
                {inspectNode ? kindLabel(inspectNode.kind) : ''}
              </span>
              {inspectNode?.kind === 'module' && index.orphanSet.has(inspectNode.key) && (
                <span className="ge-orphan-badge">{t.orphanBadge}</span>
              )}
            </header>
            <h3 className="ge-focus__name">{inspectNode?.name[locale] ?? ''}</h3>
            <p className="ge-focus__id">{inspectNode?.id}</p>
            {inspectNode?.summary?.[locale] ? (
              <p className="ge-focus__summary">{inspectNode.summary[locale]}</p>
            ) : null}
            {isOrphanView && (
              <p className="ge-focus__warn">
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 3 2.5 20h19L12 3Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                  <path d="M12 10v4.5M12 17.6v.2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
                {t.orphanWarning}
              </p>
            )}
            <div className="ge-focus__actions">
              <button type="button" className="ge-btn ge-btn--primary" onClick={() => inspectNode && openRecipe(inspectNode.key)}>
                <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                  <path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5A2.5 2.5 0 0 1 4 18.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                </svg>
                {t.recipe}
              </button>
              {inspectNode && ['domain', 'capability', 'feature'].includes(inspectNode.kind) && (
                <button type="button" className="ge-btn ge-btn--ghost" onClick={() => activateNode(inspectNode.key)}>
                  {t.drill}
                </button>
              )}
            </div>
          </section>

          {unitBom && (
            <section className="ge-card ge-bom">
              <header className="ge-card__head">
                <h3 className="ge-card__title">{t.bomTitle}</h3>
                <span className="ge-bom__total">{interpolate(t.bomTotal, { count: unitBom.total })}</span>
              </header>
              <p className="ge-bom__sub">{t.bomSubtitle}</p>
              <div className="ge-bom__groups">
                {TAXONOMY_CLASSES.map((meta) => {
                  const keys = unitBom.membersByClass[meta.id] ?? [];
                  if (keys.length === 0) return null;
                  const open = bomOpenClass === meta.id;
                  return (
                    <div className={`ge-bom__group${open ? ' is-open' : ''}`} key={meta.id}>
                      <button
                        type="button"
                        className="ge-bom__head"
                        aria-expanded={open}
                        onClick={() => setBomOpenClass(open ? null : meta.id)}
                      >
                        <span className="ge-bom__dot" style={{ background: meta.color }} aria-hidden="true" />
                        <span className="ge-bom__name">{t.classes[meta.id]}</span>
                        <span className="ge-bom__count">{keys.length}</span>
                        <svg className="ge-bom__chev" width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                      {open && (
                        <div className="ge-bom__members">
                          {keys.slice(0, 240).map((key) => {
                            const member = index.byKey.get(key);
                            if (!member) return null;
                            return (
                              <button
                                type="button"
                                key={key}
                                className="ge-bom__member"
                                onClick={() => locateBomMember(key)}
                                title={member.id}
                              >
                                <span className="ge-bom__member-name">{member.name[locale]}</span>
                                <span className="ge-bom__member-kind">{kindLabel(member.kind)}</span>
                              </button>
                            );
                          })}
                          {keys.length > 240 && (
                            <p className="ge-bom__more">{interpolate(t.bomMore, { count: keys.length - 240 })}</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <section className="ge-card ge-orphans" id="ge-orphans">
            <header className="ge-card__head ge-orphans__head">
              <div>
                <h3 className="ge-card__title">
                  <span className="ge-orphans__dot" aria-hidden="true" />
                  {t.orphansTitle}
                </h3>
                <p className="ge-orphans__count">{interpolate(t.orphansCount, { count: orphanNodes.length })}</p>
              </div>
              <span className="ge-orphans__components" title={t.componentsNote}>
                {interpolate(t.componentsNote, {
                  components: index.componentCount,
                  isolated: index.isolatedComponentCount,
                })}
              </span>
            </header>
            <p className="ge-orphans__sub">{t.orphansSubtitle}</p>
            <ul className="ge-orphan-list">
              {orphanNodes.map((node) => (
                <li key={node.key}>
                  <button
                    type="button"
                    className={`ge-orphan-item${focusTarget?.key === node.key ? ' is-selected' : ''}`}
                    onClick={() => locateOrphan(node.key)}
                  >
                    <span className="ge-orphan-item__icon" aria-hidden="true">!</span>
                    <span className="ge-orphan-item__body">
                      <span className="ge-orphan-item__name">{node.name[locale]}</span>
                      <span className="ge-orphan-item__id">{node.id}</span>
                    </span>
                    <svg className="ge-orphan-item__go" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section className="ge-card ge-legend">
            <h3 className="ge-card__title">{t.legendTitle}</h3>
            <div className="ge-legend__kinds">
              {(['root', 'app', 'domain', 'capability', 'feature', 'gate', 'requirement', 'surface', 'action', 'module'] as const).map((kind) => (
                <span className="ge-legend__kind" key={kind}>
                  <span className="ge-legend__swatch" style={{ background: KIND_COLORS[kind] }} />
                  {kindLabel(kind)}
                </span>
              ))}
            </div>
            <div className="ge-legend__edges">
              <button
                type="button"
                className={`ge-ref-toggle${referenceMode ? ' is-on' : ''}`}
                role="switch"
                aria-checked={referenceMode}
                onClick={() => setReferenceMode((value) => !value)}
              >
                <span className="ge-switch" aria-hidden="true"><span className="ge-switch__knob" /></span>
                {t.referenceToggle}
              </button>
              {EDGE_TYPES.map((type) => {
                const style = EDGE_STYLE[type];
                const on = isEdgeOn(type);
                return (
                  <button
                    type="button"
                    key={type}
                    className={`ge-legend__edge${on ? '' : ' is-off'}`}
                    aria-pressed={on}
                    onClick={() => toggleEdgeType(type)}
                  >
                    <svg width="26" height="9" aria-hidden="true">
                      <line x1="1" y1="4.5" x2="19" y2="4.5" stroke={style.color} strokeWidth="1.8" strokeDasharray={style.dashed ? '4 3' : undefined} />
                      <path d="M19 1 L24 4.5 L19 8 Z" fill={style.color} />
                    </svg>
                    <span>{t.edges[type] ?? type}</span>
                  </button>
                );
              })}
            </div>
          </section>
        </aside>
      </div>
      {searchPopover}
    </div>
  );
}
