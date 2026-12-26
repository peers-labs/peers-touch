import { create } from 'zustand';
import { listen } from '@tauri-apps/api/event';
import {
  browserHostInfo,
  browserStationCreate,
  browserStationList,
  browserStationReconcile,
  browserStationRemove,
  browserStationUpdate,
  browserWorkerCloseTab,
  browserWorkerControl,
  browserWorkerCreate,
  browserWorkerHistory,
  browserWorkerInsertText,
  browserWorkerInspect,
  browserWorkerList,
  browserWorkerNavigate,
  browserWorkerOpenTab,
  browserWorkerRemove,
  browserWorkerScreencastStart,
  browserWorkerScreencastStop,
  browserWorkerSendKey,
  browserWorkerSendMouse,
  browserWorkerSendWheel,
  type BrowserHostInfo,
  type BrowserMouseKind,
  type BrowserSessionMeta,
  type BrowserStationSession,
  type BrowserTabMeta,
  type BrowserHandoffView,
  type BrowserControlInput,
} from '../services/desktop_api';
import { api } from '../services/desktop_api';
import { log } from '../utils/logger';
import { useChatStore } from './chat';
import { useSessionStore } from './session';
import { isAgentDraftKey } from './agentDraft';
import { browserSessionCleanupError, createBrowserSessionLifetime } from './browserSessionLifetime';
import {
  agentQuestionDraftOwner,
  controlCanonicalFromMeta,
  parseStrictLeaseVersion,
  type BrowserControlConfirmed,
  type BrowserControlDraft,
  type BrowserControlOriginal,
  type BrowserControlScope,
} from '../storage/desktopAgentQuestionDrafts';

// Device-held browser inventory. The worker's engine selects native embedded
// WebKit or an explicit CDP consumer; Agent tools and human navigation keep
// the same task/session/tab identity and common control lease.

const STATION_RUNNING = 'BROWSER_SESSION_STATUS_ACTIVE';
const STATION_CLOSED = 'BROWSER_SESSION_STATUS_CLOSED';
const STATION_LEASE_HUMAN = 'BROWSER_CONTROL_LEASE_HUMAN';
const FRAME_EVENT = 'peers-touch://browser-frame-event';

// Crockford Base32 ULID — matches the Station id contract brows-<26 chars>.
const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function newBrowserSessionId(): string {
  let time = Date.now();
  const timeChars = new Array<string>(10);
  for (let i = 9; i >= 0; i -= 1) {
    timeChars[i] = ULID_ALPHABET[time % 32];
    time = Math.floor(time / 32);
  }
  const randomChars = new Array<string>(16);
  for (let i = 0; i < 16; i += 1) {
    randomChars[i] = ULID_ALPHABET[Math.floor(Math.random() * 32)];
  }
  return `brows-${timeChars.join('')}${randomChars.join('')}`;
}

export interface BrowserSessionView {
  sessionId: string;
  conversationId: string;
  engine: string;
  status: 'active' | 'closed' | 'unknown';
  lease: 'agent' | 'human';
  leaseVersion?: number;
  handoff?: BrowserHandoffView;
  tabs: BrowserTabMeta[];
  live: boolean;
}

export interface BrowserFrameView {
  dataUrl: string;
  width: number;
  height: number;
  at: number;
}

// A worker-confirmed return projection scoped to the exact runtime context that
// validated it. It is a local recovery token, never a Station receipt.
export interface ValidatedBrowserReturn {
  conversationId: string;
  requestId: string;
  confirmed: BrowserControlConfirmed;
  actor: string;
  station: string;
  device: string;
  sessionEpoch: number;
  lifetimeEpoch: number;
}

interface FramePayload {
  sessionId: string;
  tabId: string;
  dataB64: string;
  width: number;
  height: number;
}

interface SessionEventPayload {
  sessionId: string;
  kind: 'meta' | 'closed';
  meta?: BrowserSessionMeta;
  status?: string;
  activeTabId?: string;
}

export interface MouseInput {
  kind: BrowserMouseKind;
  x: number;
  y: number;
  button?: 'left' | 'right' | 'middle';
  buttons: number;
  clickCount: number;
}

interface BrowserSessionState {
  host: BrowserHostInfo | null;
  sessionsByConversation: Record<string, BrowserSessionView[]>;
  activeSessionByConversation: Record<string, string>;
  activeTabByConversation: Record<string, string>;
  frameByTab: Record<string, BrowserFrameView>;
  addressDraftByTab: Record<string, { url: string; value: string }>;
  closedTabUrlsByConversation: Record<string, string[]>;
  hostChecked: boolean;
  deviceId: string;
  validatedReturnsByRequest: Record<string, ValidatedBrowserReturn>;
  setDeviceId: (deviceId: string) => void;
  getValidatedReturn: (conversationId: string, requestId: string) => BrowserControlConfirmed | null;
  probeHost: () => Promise<void>;
  initConversation: (conversationId: string, deviceId: string) => Promise<void>;
  selectSession: (conversationId: string, sessionId: string) => void;
  selectTab: (conversationId: string, tabId: string) => void;
  setAddressDraft: (tabId: string, url: string, value: string) => void;
  reopenTab: (conversationId: string) => Promise<void>;
  createSession: (input: {
    conversationId: string;
    turnId?: string;
    initialUrl?: string;
    deviceId: string;
  }) => Promise<BrowserSessionView>;
  openTab: (conversationId: string, url?: string) => Promise<void>;
  closeTab: (conversationId: string, tabId: string) => Promise<void>;
  navigate: (conversationId: string, tabId: string, url: string) => Promise<void>;
  history: (
    conversationId: string,
    tabId: string,
    direction: 'back' | 'forward' | 'reload',
  ) => Promise<void>;
  removeSession: (conversationId: string) => Promise<void>;
  changeControl: (conversationId: string, requestId: string, action: 'takeover' | 'return' | 'replace',
    replacement?: { sessionId: string; tabId: string }) => Promise<BrowserControlConfirmed>;
  startStream: (sessionId: string, tabId: string, width: number, height: number) => Promise<void>;
  stopStream: (sessionId: string, tabId: string) => Promise<void>;
  sendMouse: (sessionId: string, tabId: string, input: MouseInput) => Promise<void>;
  sendWheel: (
    sessionId: string,
    tabId: string,
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
  ) => Promise<void>;
  sendKey: (
    sessionId: string,
    tabId: string,
    kind: 'down' | 'up',
    key: string,
    code: string,
    modifiers: number,
  ) => Promise<void>;
  insertText: (sessionId: string, tabId: string, text: string) => Promise<void>;
}

/**
 * The omnibox draft is keyed by tab id once a tab exists, but the start form
 * stores it under the conversation key while no tab is published yet. A
 * createSession publish flips the key and briefly exposes an about:blank tab;
 * without the fallback below the controlled field collapses to '' for the
 * whole navigation, which reads as the address bar flashing. Blank baselines
 * ('' and 'about:blank') are the same empty location for draft ownership.
 */
export function isBlankBrowserUrl(url: string | null | undefined): boolean {
  return !url || url === 'about:blank';
}

export function resolveAddressDraft(input: {
  tabId?: string;
  conversationId: string;
  tabUrl?: string;
  drafts: Record<string, { url: string; value: string }>;
}): string {
  const { tabId, conversationId, tabUrl = '', drafts } = input;
  const saved = (tabId ? drafts[tabId] : undefined) ?? drafts[conversationId];
  const address = isBlankBrowserUrl(tabUrl) ? '' : tabUrl;
  if (!saved) return address;
  const baselineMatches = saved.url === tabUrl
    || (isBlankBrowserUrl(saved.url) && isBlankBrowserUrl(tabUrl));
  return baselineMatches ? saved.value : address;
}

function stationStatusToView(status: string): BrowserSessionView['status'] {
  switch (status) {
    case STATION_CLOSED:
      return 'closed';
    case STATION_RUNNING:
      return 'active';
    default:
      return 'unknown';
  }
}

function stationLeaseToView(lease: string): BrowserSessionView['lease'] {
  return lease === STATION_LEASE_HUMAN ? 'human' : 'agent';
}

function viewStatusToStation(status: BrowserSessionView['status']): number {
  if (status === 'active') return 1;
  if (status === 'closed') return 2;
  return 3;
}

function viewLeaseToStation(lease: BrowserSessionView['lease']): number {
  return lease === 'human' ? 2 : 1;
}

function mergeSessions(
  conversationId: string,
  stationRows: BrowserStationSession[],
  liveMap: Map<string, BrowserSessionMeta>,
): BrowserSessionView[] {
  return stationRows.map((row) => {
    const live = liveMap.get(row.sessionId);
    const status = live
      ? (live.status as BrowserSessionView['status'])
      : row.status === STATION_RUNNING
        ? 'unknown'
        : stationStatusToView(row.status);
    return {
      sessionId: row.sessionId,
      conversationId,
      engine: row.engine,
      status,
      lease: live ? (live.lease as BrowserSessionView['lease']) : stationLeaseToView(row.lease),
      leaseVersion: Number(row.leaseVersion ?? live?.leaseVersion ?? 0),
      handoff: row.handoff,
      tabs: live?.tabs ?? row.tabs ?? [],
      live: Boolean(live),
    };
  });
}

async function reportSession(meta: BrowserSessionMeta): Promise<void> {
  const viewStatus: BrowserSessionView['status'] =
    meta.status === 'closed' ? 'closed' : meta.status === 'unknown' ? 'unknown' : 'active';
  try {
    await browserStationUpdate({
      sessionId: meta.sessionId,
      status: viewStatusToStation(viewStatus),
      lease: viewLeaseToStation(meta.lease as BrowserSessionView['lease']),
      tabs: meta.tabs,
      expectedLeaseVersion: meta.leaseVersion,
    });
  } catch (error) {
    log.warn('browser', 'failed to report session state', {
      sessionId: meta.sessionId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

let frameEventBound = false;
function bindFrameEvents(): void {
  if (frameEventBound) return;
  frameEventBound = true;
  void listen<FramePayload>(FRAME_EVENT, (event) => {
    const payload = event.payload;
    if (!payload?.tabId) return;
    useBrowserSessionsStore.setState((state) => ({
      frameByTab: {
        ...state.frameByTab,
        [payload.tabId]: {
          dataUrl: `data:image/jpeg;base64,${payload.dataB64}`,
          width: payload.width,
          height: payload.height,
          at: Date.now(),
        },
      },
    }));
  });
  // Rust emits fresh tab inventory on in-page navigation (screencast location
  // poll) so the tab strip and address bar stay live without a refetch.
  void listen<SessionEventPayload>('peers-touch://browser-session-event', (event) => {
    const payload = event.payload;
    if (!payload?.sessionId) return;
    if (payload.kind === 'meta' && payload.meta) {
      const meta = payload.meta;
      useBrowserSessionsStore.setState((state) => {
        const next: typeof state.sessionsByConversation = {};
        const activeTabs = { ...state.activeTabByConversation };
        for (const [conversationId, sessions] of Object.entries(state.sessionsByConversation)) {
          let changed = false;
          const views = sessions.map((view) => {
            if (view.sessionId !== meta.sessionId) return view;
            changed = true;
            return {
              ...view,
              status: (meta.status === 'closed'
                ? 'closed'
                : meta.status === 'unknown'
                  ? 'unknown'
                  : 'active') as BrowserSessionView['status'],
              tabs: meta.tabs,
              lease: meta.lease as BrowserSessionView['lease'],
              leaseVersion: meta.leaseVersion,
            };
          });
          if (changed) next[conversationId] = views;
          else next[conversationId] = sessions;
          if (changed && state.activeSessionByConversation[conversationId] === meta.sessionId
            && payload.activeTabId && meta.tabs.some(tab => tab.tabId === payload.activeTabId)) {
            activeTabs[conversationId] = payload.activeTabId;
          }
        }
        return { sessionsByConversation: next, activeTabByConversation: activeTabs };
      });
    }
  });
}

// Active streams keyed by tab: restarting a stream (resize/tab switch) stops
// the previous supervisor. The viewport is reported in CSS pixels.
const streamSizes = new Map<string, { width: number; height: number }>();
const sessionLifetime = createBrowserSessionLifetime();

// ---------------------------------------------------------------------------
// Exact browser-control recovery context
//
// The durable intent scope deliberately excludes the transient session epoch.
// The publication token carries actor/Station/device/epoch/local lifetime so a
// late worker response after any identity/resource change can never publish.
// ---------------------------------------------------------------------------

interface ControlContext {
  actor: string;
  station: string;
  device: string;
  conversationId: string;
  requestId: string;
  sessionEpoch: number;
  lifetimeEpoch: number;
  occurrence: number;
}

const controlOccurrences = new Map<string, number>();
const controlFlights = new Map<string, Promise<BrowserControlConfirmed>>();

function controlReturnKey(conversationId: string, requestId: string): string {
  return `${conversationId}\u0000${requestId}`;
}

function controlFlightKey(scope: BrowserControlScope, input: BrowserControlInput): string {
  return JSON.stringify([
    scope.actor, scope.station, scope.device, scope.conversationId, scope.requestId,
    input.action, input.sessionId, input.tabId, input.expectedLeaseVersion,
    input.replacementSessionId ?? null, input.replacementExpectedLeaseVersion ?? null,
  ]);
}

function currentSessionIdentity(): { actor: string; station: string; epoch: number } {
  const sessionState = useSessionStore.getState();
  return {
    actor: sessionState.currentUser?.actorPtid ?? '',
    station: sessionState.stationPeerId ?? '',
    epoch: parseStrictLeaseVersion(sessionState.sessionEpoch, 'session epoch'),
  };
}

function captureControlContext(conversationId: string, requestId: string): ControlContext {
  const identity = currentSessionIdentity();
  if (!identity.actor) {
    throw new Error('browser control requires the authenticated actor');
  }
  if (!identity.station) {
    throw new Error('browser control requires the bound Station');
  }
  const device = useBrowserSessionsStore.getState().deviceId;
  if (!device) {
    throw new Error('browser control requires the original device identity');
  }
  const occurrence = (controlOccurrences.get(conversationId) ?? 0) + 1;
  controlOccurrences.set(conversationId, occurrence);
  return {
    actor: identity.actor,
    station: identity.station,
    sessionEpoch: identity.epoch,
    device,
    conversationId,
    requestId,
    lifetimeEpoch: sessionLifetime.epoch(conversationId),
    occurrence,
  };
}

function assertControlContext(context: ControlContext): void {
  const identity = currentSessionIdentity();
  if (identity.actor !== context.actor || identity.station !== context.station
    || identity.epoch !== context.sessionEpoch
    || sessionLifetime.epoch(context.conversationId) !== context.lifetimeEpoch) {
    const error = new Error(
      'browser control result fenced because its actor, Station, epoch or resource lifetime changed',
    ) as Error & { code: string };
    error.code = 'BROWSER_CONTROL_CONTEXT_STALE';
    throw error;
  }
}

function controlScope(context: ControlContext): BrowserControlScope {
  return {
    actor: context.actor,
    station: context.station,
    device: context.device,
    conversationId: context.conversationId,
    requestId: context.requestId,
  };
}

function findHandoffSourceSession(
  conversationId: string,
  requestId: string,
): BrowserSessionView {
  const session = useBrowserSessionsStore.getState()
    .sessionsByConversation[conversationId]
    ?.find((row) => row.handoff?.requestId === requestId);
  if (!session?.handoff) {
    throw new Error('The original browser wait is unavailable. Reload this task.');
  }
  return session;
}

/**
 * Capture the FIRST exact intent from the original handoff rows. Source and
 * replacement clocks are resolved independently and strictly; `0` is valid.
 * This is only used when no immutable pending intent exists.
 */
function captureExactControl(
  conversationId: string,
  requestId: string,
  action: 'takeover' | 'return' | 'replace',
  replacement: { sessionId: string; tabId: string } | undefined,
): { input: BrowserControlInput; original: BrowserControlOriginal } {
  const source = findHandoffSourceSession(conversationId, requestId);
  const handoff = source.handoff!;
  if (action !== 'replace' && !source.live) {
    throw new Error('The original browser is offline. Reconnect its device or select a same-site tab in this task.');
  }
  const sourceClock = parseStrictLeaseVersion(source.leaseVersion, 'source');
  const original: BrowserControlOriginal = {
    sourceSessionId: source.sessionId,
    sourceTabId: handoff.tabId,
    turnId: handoff.turnId,
    attemptId: handoff.attemptId,
    origin: handoff.origin,
    decisionOwner: 'tool_decision',
  };

  if (action === 'replace') {
    if (!replacement?.sessionId || !replacement.tabId) {
      throw new Error('The original replacement browser session is required for replace.');
    }
    const target = useBrowserSessionsStore.getState()
      .sessionsByConversation[conversationId]
      ?.find((row) => row.sessionId === replacement.sessionId);
    if (!target) {
      throw new Error('The original replacement browser session is unavailable.');
    }
    const targetClock = parseStrictLeaseVersion(target.leaseVersion, 'replacement');
    const input: BrowserControlInput = {
      action,
      sessionId: source.sessionId,
      conversationId,
      requestId,
      tabId: replacement.tabId,
      expectedLeaseVersion: sourceClock,
      replacementSessionId: replacement.sessionId,
      replacementExpectedLeaseVersion: targetClock,
    };
    return { input, original };
  }

  const input: BrowserControlInput = {
    action,
    sessionId: source.sessionId,
    conversationId,
    requestId,
    tabId: replacement?.tabId ?? handoff.tabId,
    expectedLeaseVersion: sourceClock,
  };
  return { input, original };
}

/**
 * Consume only the successful result of the SAME original browser_control call.
 * Session/tab/request/action/clock identity is checked; the Rust/Station owner
 * remains authoritative for receipts and current canonical CAS.
 */
function validateOriginalControlResult(
  input: BrowserControlInput,
  meta: BrowserSessionMeta,
): BrowserControlConfirmed {
  if (!meta || typeof meta !== 'object') {
    throw new Error('browser control returned no canonical session');
  }
  const canonicalSessionId = input.action === 'replace'
    ? input.replacementSessionId
    : input.sessionId;
  if (meta.sessionId !== canonicalSessionId) {
    throw new Error('browser control result session does not match the original control session');
  }
  if (meta.handoffRequestId !== input.requestId) {
    throw new Error('browser control result request does not match the original request');
  }
  if (!meta.tabs.some((tab) => tab.tabId === input.tabId)) {
    throw new Error('browser control result tab does not match the original tab');
  }
  const resultClock = parseStrictLeaseVersion(meta.leaseVersion, 'result');
  const floorClock = input.action === 'replace'
    ? input.replacementExpectedLeaseVersion
    : input.expectedLeaseVersion;
  if (resultClock < floorClock) {
    throw new Error('browser control result lease version is older than the exact requested clock');
  }
  return {
    input,
    canonical: controlCanonicalFromMeta(meta),
  };
}

// Classification entry for a persisted confirmed return.
function draftConfirmedReturn(
  draft: BrowserControlDraft,
): BrowserControlConfirmed | null {
  if (draft.phase !== 'returned_but_undecided' && draft.phase !== 'worker_confirmed') {
    return null;
  }
  // Only a return confirmation can authorize the ToolDecision path.
  if (draft.confirmed?.input.action !== 'return') return null;
  return draft.confirmed;
}

type ControlSet = (
  partial: Partial<BrowserSessionState> | ((state: BrowserSessionState) => Partial<BrowserSessionState>),
) => void;

function publishValidatedReturn(
  set: ControlSet,
  context: ControlContext,
  confirmed: BrowserControlConfirmed,
): void {
  const entry: ValidatedBrowserReturn = {
    conversationId: context.conversationId,
    requestId: context.requestId,
    confirmed,
    actor: context.actor,
    station: context.station,
    device: context.device,
    sessionEpoch: context.sessionEpoch,
    lifetimeEpoch: context.lifetimeEpoch,
  };
  set((state) => ({
    validatedReturnsByRequest: {
      ...state.validatedReturnsByRequest,
      [controlReturnKey(context.conversationId, context.requestId)]: entry,
    },
  }));
}

/**
 * New epoch/renderer recovery cannot trust a persisted confirmed result. It
 * re-reads the original worker metadata through the same adapter (no new CAS
 * advance) and only then republishes the validated return token.
 */
async function verifyConfirmedReturnViaAdapter(
  confirmed: BrowserControlConfirmed,
  assertCurrent: () => void,
): Promise<BrowserControlConfirmed> {
  const canonical = confirmed.canonical;
  const meta = await browserWorkerInspect(canonical.sessionId);
  assertCurrent();
  if (meta.sessionId !== canonical.sessionId
    || meta.handoffRequestId !== confirmed.input.requestId
    || parseStrictLeaseVersion(meta.leaseVersion, 'verify result') < canonical.leaseVersion
    || !meta.tabs.some((tab) => tab.tabId === confirmed.input.tabId)) {
    throw new Error('The confirmed browser return is no longer current; reconcile the original browser');
  }
  return { input: confirmed.input, canonical: controlCanonicalFromMeta(meta) };
}

export const useBrowserSessionsStore = create<BrowserSessionState>((set, get) => ({
  host: null,
  sessionsByConversation: {},
  activeSessionByConversation: {},
  activeTabByConversation: {},
  frameByTab: {},
  addressDraftByTab: {},
  closedTabUrlsByConversation: {},
  hostChecked: false,
  deviceId: '',
  validatedReturnsByRequest: {},

  setDeviceId: (deviceId) => set({ deviceId }),

  getValidatedReturn: (conversationId, requestId) => {
    const entry = get().validatedReturnsByRequest[controlReturnKey(conversationId, requestId)];
    if (!entry) return null;
    // The token is only valid inside the exact actor/Station/epoch/lifetime
    // that validated it. A renewed epoch or retired resource forces adapter
    // metadata re-verification through changeControl instead of trusting local
    // confirmed state.
    const identity = currentSessionIdentity();
    if (identity.actor !== entry.actor || identity.station !== entry.station
      || identity.epoch !== entry.sessionEpoch
      || sessionLifetime.epoch(conversationId) !== entry.lifetimeEpoch) {
      return null;
    }
    return entry.confirmed;
  },

  probeHost: async () => {
    bindFrameEvents();
    try {
      const host = await browserHostInfo();
      set({ host, hostChecked: true });
    } catch {
      set({
        host: { available: false, engine: '', version: '', path: '' },
        hostChecked: true,
      });
    }
  },

  initConversation: async (conversationId, deviceId) => {
    const epoch = sessionLifetime.epoch(conversationId);
    // Fence both the local resource lifetime and the authenticated login
    // context. A renewed Session epoch or actor/Station replacement must not
    // publish a late hydration into the new view.
    const initiatingIdentity = currentSessionIdentity();
    const current = () => sessionLifetime.isCurrent(conversationId, epoch)
      && (() => {
        const identity = currentSessionIdentity();
        return identity.actor === initiatingIdentity.actor
          && identity.station === initiatingIdentity.station
          && identity.epoch === initiatingIdentity.epoch;
      })();
    // A browser opened before the first message belongs to that exact draft.
    // Bind it through the existing registration owner when Chat promotes the
    // draft, retaining the original worker/page rather than creating a copy.
    const promotions = useChatStore.getState().draftPromotions;
    const promotedDrafts = Object.entries(promotions)
      .filter(([, target]) => target === conversationId)
      .map(([draft]) => draft);
    for (const draft of promotedDrafts) {
      for (const session of get().sessionsByConversation[draft] ?? []) {
        if (session.status !== 'active') continue;
        await browserStationCreate({
          sessionId: session.sessionId, conversationId, deviceId, engine: session.engine,
        });
        if (!current()) return;
      }
      set(state => {
        const sessions = { ...state.sessionsByConversation };
        const activeSessions = { ...state.activeSessionByConversation };
        const activeTabs = { ...state.activeTabByConversation };
        const closedTabs = { ...state.closedTabUrlsByConversation };
        const targetViews = sessions[conversationId] ?? [];
        const targetIds = new Set(targetViews.map(session => session.sessionId));
        sessions[conversationId] = [...targetViews, ...(sessions[draft] ?? [])
          .filter(session => !targetIds.has(session.sessionId))
          .map(session => ({ ...session, conversationId }))];
        activeSessions[conversationId] = activeSessions[conversationId] || activeSessions[draft] || '';
        activeTabs[conversationId] = activeTabs[conversationId] || activeTabs[draft] || '';
        closedTabs[conversationId] = closedTabs[conversationId] ?? closedTabs[draft] ?? [];
        delete sessions[draft];
        delete activeSessions[draft];
        delete activeTabs[draft];
        delete closedTabs[draft];
        return {
          sessionsByConversation: sessions,
          activeSessionByConversation: activeSessions,
          activeTabByConversation: activeTabs,
          closedTabUrlsByConversation: closedTabs,
        };
      });
    }
    const [liveList, stationRows] = await Promise.all([
      browserWorkerList(),
      browserStationList(conversationId),
    ]);
    if (!current()) return;
    const liveMap = new Map(liveList.map((meta) => [meta.sessionId, meta]));
    const views = mergeSessions(conversationId, stationRows, liveMap);
    if (isAgentDraftKey(conversationId)) {
      // Station stores drafts unbound; the original local draft map supplies
      // only ownership while the worker inventory supplies liveness and tabs.
      for (const view of get().sessionsByConversation[conversationId] ?? []) {
        const live = liveMap.get(view.sessionId);
        if (live) views.push({ ...view, tabs: live.tabs, live: true });
      }
    }
    if (deviceId) {
      const liveIds = liveList.map((meta) => meta.sessionId);
      const reconciled = await browserStationReconcile(deviceId, liveIds).catch(
        () => [] as BrowserStationSession[],
      );
      if (!current()) return;
      if (reconciled.length > 0 && !isAgentDraftKey(conversationId)) {
        const reMap = new Map(liveList.map((meta) => [meta.sessionId, meta]));
        views.splice(0, views.length, ...mergeSessions(conversationId,
          reconciled.filter((row) => row.conversationId === conversationId), reMap));
      }
    }
    set((state) => {
      const selected = state.activeSessionByConversation[conversationId];
      const activeSession =
        views.find(session => session.sessionId === selected)?.sessionId
        ?? views.find((session) => session.status === 'active')?.sessionId
        ?? '';
      const sessionView = views.find((session) => session.sessionId === activeSession) ?? null;
      const activeTab =
        sessionView?.tabs.find(tab => tab.tabId === state.activeTabByConversation[conversationId])?.tabId
        ?? sessionView?.tabs[0]?.tabId
        ?? '';
      return {
        deviceId,
        sessionsByConversation: { ...state.sessionsByConversation, [conversationId]: views },
        activeSessionByConversation: {
          ...state.activeSessionByConversation,
          [conversationId]: activeSession,
        },
        activeTabByConversation: {
          ...state.activeTabByConversation,
          [conversationId]: activeTab,
        },
      };
    });
  },

  selectSession: (conversationId, sessionId) => {
    set((state) => ({
      activeSessionByConversation: {
        ...state.activeSessionByConversation,
        [conversationId]: sessionId,
      },
    }));
  },

  selectTab: (conversationId, tabId) => {
    set((state) => ({
      activeTabByConversation: {
        ...state.activeTabByConversation,
        [conversationId]: tabId,
      },
    }));
  },

  setAddressDraft: (tabId, url, value) => set(state => ({
    addressDraftByTab: { ...state.addressDraftByTab, [tabId]: { url, value } },
  })),

  reopenTab: async conversationId => {
    const urls = get().closedTabUrlsByConversation[conversationId] ?? [];
    const url = urls[urls.length - 1];
    if (!url) return;
    const active = get().sessionsByConversation[conversationId]?.find(
      session => session.sessionId === get().activeSessionByConversation[conversationId] && session.live,
    );
    if (active) await get().openTab(conversationId, url);
    else await get().createSession({ conversationId, deviceId: get().deviceId, initialUrl: url });
    set(state => ({ closedTabUrlsByConversation: {
      ...state.closedTabUrlsByConversation, [conversationId]: urls.slice(0, -1),
    } }));
  },

  createSession: async ({ conversationId, turnId, initialUrl, deviceId }) => {
    const sessionId = newBrowserSessionId();
    const creation = sessionLifetime.begin(conversationId, sessionId);
    const assertCurrent = () => {
      if (creation.retired) throw new Error('browser session creation cancelled');
    };
    let workerCreated = false;
    let registrationAttempted = false;
    let published = false;
    try {
      const workerMeta = await browserWorkerCreate(sessionId);
      workerCreated = true;
      assertCurrent();
      registrationAttempted = true;
      await browserStationCreate({
        sessionId,
        conversationId,
        turnId,
        deviceId,
        engine: workerMeta.engine,
      });
      assertCurrent();
      // Registration commits ownership before navigation. A navigation failure
      // leaves this original page editable instead of losing an unbound draft.
      set(state => ({
        deviceId,
        sessionsByConversation: { ...state.sessionsByConversation,
          [conversationId]: [...(state.sessionsByConversation[conversationId] ?? []), {
            sessionId, conversationId, engine: workerMeta.engine,
            status: 'active', lease: workerMeta.lease as BrowserSessionView['lease'],
            tabs: workerMeta.tabs, live: true,
          }],
        },
        activeSessionByConversation: { ...state.activeSessionByConversation, [conversationId]: sessionId },
        activeTabByConversation: { ...state.activeTabByConversation, [conversationId]: workerMeta.tabs[0]?.tabId ?? '' },
      }));
      published = true;
      let meta = workerMeta;
      if (initialUrl && meta.tabs[0]?.tabId) {
        await browserWorkerNavigate(sessionId, meta.tabs[0].tabId, initialUrl);
        assertCurrent();
        meta = await browserWorkerInspect(sessionId);
        assertCurrent();
      }
      await get().initConversation(conversationId, deviceId);
      assertCurrent();
      void reportSession(meta);
      return (
        get().sessionsByConversation[conversationId]?.find((s) => s.sessionId === sessionId)
        ?? {
          sessionId,
          conversationId,
          engine: meta.engine,
          status: 'active',
          lease: 'agent',
          tabs: meta.tabs,
          live: true,
        }
      );
    } finally {
      let cleanupError: unknown;
      if (workerCreated && (creation.retired || !published)) {
        const cleanup = await Promise.allSettled([
          browserWorkerRemove(sessionId),
          ...(registrationAttempted ? [browserStationRemove(sessionId)] : []),
        ]);
        const failures = cleanup.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
        if (failures.length) cleanupError = browserSessionCleanupError(
          failures.map(result => result.reason), `failed to retire browser session ${sessionId}`,
        );
      }
      creation.finish(cleanupError);
      if (cleanupError) throw cleanupError;
    }
  },

  openTab: async (conversationId, url = 'about:blank') => {
    const sessionId = get().activeSessionByConversation[conversationId];
    if (!sessionId) throw new Error('no active browser session');
    const tab = await browserWorkerOpenTab(sessionId, url);
    const meta = await browserWorkerInspect(sessionId);
    await get().initConversation(conversationId, get().deviceId);
    get().selectTab(conversationId, tab.tabId);
    void reportSession(meta);
  },

  closeTab: async (conversationId, tabId) => {
    const sessionId = get().activeSessionByConversation[conversationId];
    if (!sessionId) return;
    const session = get().sessionsByConversation[conversationId]?.find(view => view.sessionId === sessionId);
    const closedTab = session?.tabs.find(tab => tab.tabId === tabId);
    await get().stopStream(sessionId, tabId).catch(() => undefined);
    await browserWorkerCloseTab(sessionId, tabId);
    const meta = await browserWorkerInspect(sessionId);
    set((state) => {
      const nextFrames = { ...state.frameByTab };
      const drafts = { ...state.addressDraftByTab };
      delete nextFrames[tabId];
      delete drafts[tabId];
      const remaining = meta.tabs.map((tab) => tab.tabId);
      const nextActive =
        state.activeTabByConversation[conversationId] === tabId
          ? remaining[0] ?? ''
          : state.activeTabByConversation[conversationId];
      return { frameByTab: nextFrames, addressDraftByTab: drafts,
        closedTabUrlsByConversation: { ...state.closedTabUrlsByConversation,
          [conversationId]: closedTab ? [...(state.closedTabUrlsByConversation[conversationId] ?? []), closedTab.url].slice(-20)
            : state.closedTabUrlsByConversation[conversationId] ?? [],
        },
        activeTabByConversation: {
          ...state.activeTabByConversation,
          [conversationId]: nextActive,
        } };
    });
    await get().initConversation(conversationId, get().deviceId);
    void reportSession(meta);
  },

  navigate: async (conversationId, tabId, url) => {
    const sessionId = get().activeSessionByConversation[conversationId];
    if (!sessionId) throw new Error('no active browser session');
    await browserWorkerNavigate(sessionId, tabId, url);
    const meta = await browserWorkerInspect(sessionId);
    await get().initConversation(conversationId, get().deviceId);
    void reportSession(meta);
  },

  history: async (conversationId, tabId, direction) => {
    const sessionId = get().activeSessionByConversation[conversationId];
    if (!sessionId) throw new Error('no active browser session');
    await browserWorkerHistory(sessionId, tabId, direction);
    const meta = await browserWorkerInspect(sessionId);
    await get().initConversation(conversationId, get().deviceId);
    void reportSession(meta);
  },

  removeSession: async (conversationId) => {
    // Retire before the first await, including creations not yet registered.
    const pending = sessionLifetime.retire(conversationId);
    const sessionId = get().activeSessionByConversation[conversationId];
    const creationOwnsCleanup = pending.some(creation => creation.sessionId === sessionId);
    // Collect the session's tabs before dropping it so per-tab frames and
    // address drafts are purged too. The conversationId key is the no-tab
    // address-draft fallback used by the start surface; leaving it would make
    // a reopened Browser show the previous URL with an empty viewport.
    const removedSession = (get().sessionsByConversation[conversationId] ?? [])
      .find((session) => session.sessionId === sessionId);
    const purgedDraftKeys = new Set<string>([
      conversationId,
      ...(removedSession?.tabs ?? []).map((tab) => tab.tabId),
    ]);
    // Drop only this operation's projection synchronously. A quick reopen
    // can publish a replacement while the old worker is still stopping.
    set((state) => {
      const frameByTab = { ...state.frameByTab };
      const addressDraftByTab = { ...state.addressDraftByTab };
      for (const draftKey of purgedDraftKeys) {
        delete frameByTab[draftKey];
        delete addressDraftByTab[draftKey];
      }
      return {
        activeSessionByConversation: { ...state.activeSessionByConversation, [conversationId]: '' },
        activeTabByConversation: { ...state.activeTabByConversation, [conversationId]: '' },
        frameByTab,
        addressDraftByTab,
        sessionsByConversation: {
          ...state.sessionsByConversation,
          [conversationId]: (state.sessionsByConversation[conversationId] ?? []).filter(
            (session) => session.sessionId !== sessionId,
          ),
        },
      };
    });
    const failures: unknown[] = [];
    if (sessionId) {
      for (const key of streamSizes.keys()) {
        if (key.startsWith(`${sessionId}:`)) {
          const [, tabId] = key.split(':');
          streamSizes.delete(key);
          if (!creationOwnsCleanup) {
            await browserWorkerScreencastStop(sessionId, tabId).catch(error => failures.push(error));
          }
        }
      }
      if (!creationOwnsCleanup) {
        const cleanup = await Promise.allSettled([
          browserWorkerRemove(sessionId),
          browserStationRemove(sessionId),
        ]);
        for (const result of cleanup) if (result.status === 'rejected') failures.push(result.reason);
      }
    }
    await Promise.all(pending.map(creation => creation.completed));
    for (const creation of pending) if (creation.cleanupError) failures.push(creation.cleanupError);
    if (failures.length) throw browserSessionCleanupError(failures, 'failed to close browser session');
    // A pending handoff survives worker teardown on Station. Restore that
    // original row immediately so the task can offer its replacement action.
    if (!get().activeSessionByConversation[conversationId]) {
      await get().initConversation(conversationId, get().deviceId);
    }
  },

  changeControl: async (conversationId, requestId, action, replacement) => {
    // Capture the full runtime token before the first await. The durable scope
    // below excludes the transient epoch; publication fences include it.
    const context = captureControlContext(conversationId, requestId);
    const assertCurrent = () => assertControlContext(context);
    const scope = controlScope(context);

    // 1. Recover the exact durable intent before reading any mutable handoff.
    let draft = await agentQuestionDraftOwner.loadControl(scope, assertCurrent);
    assertCurrent();

    let input: BrowserControlInput;
    let original: BrowserControlOriginal;

    const pendingInput = draft?.phase === 'transfer_pending' ? draft.pending ?? null : null;
    const confirmedReturn = draft ? draftConfirmedReturn(draft) : null;
    if (pendingInput) {
      // An uncertain transfer already owns the immutable exact input. The
      // current Station/worker rows may have moved (handoff committed, source
      // row deleted); never rebuild clocks or source from them.
      input = pendingInput;
      original = draft!.original;
    } else if (confirmedReturn && action === 'return') {
      // A persisted worker-confirmed return is not a fresh lifecycle token.
      // Re-verify the canonical metadata through the original adapter before
      // allowing the decision-only retry; do not advance CAS again.
      const verified = await verifyConfirmedReturnViaAdapter(confirmedReturn, assertCurrent);
      assertCurrent();
      publishValidatedReturn(set, context, verified);
      return verified;
    } else if (draft && draft.confirmed) {
      // A prior takeover/replace is confirmed and the caller requests the next
      // action. Build its exact input from the current canonical rows while the
      // original source lineage stays immutable.
      const captured = captureExactControl(conversationId, requestId, action, replacement);
      input = captured.input;
      original = draft.original;
    } else {
      const captured = captureExactControl(conversationId, requestId, action, replacement);
      input = captured.input;
      original = captured.original;
    }

    // Merge only a concurrent call carrying the byte-identical exact input.
    const flightKey = controlFlightKey(scope, input);
    const existingFlight = controlFlights.get(flightKey);
    if (existingFlight) return existingFlight;

    const operation = (async () => {
      // 2. Durably persist the exact intent and pass a raw readback BEFORE the
      //    worker RPC. Storage failure must block the control call.
      draft = await agentQuestionDraftOwner.prepareControl(scope, original, input, assertCurrent);
      assertCurrent();

      // 3. Invoke the original worker control adapter.
      const meta = await browserWorkerControl(input);
      assertCurrent();

      // 4. Accept only the same original result with matching identity.
      const confirmed = validateOriginalControlResult(input, meta);

      // 5. Persist the confirmation with readback before publishing.
      draft = await agentQuestionDraftOwner.confirmControl(scope, input, confirmed, assertCurrent);
      assertCurrent();

      // 6. Refresh and publish only into the still-current context.
      await get().initConversation(conversationId, context.device);
      assertCurrent();
      if (action === 'return') {
        publishValidatedReturn(set, context, confirmed);
      }
      const canonicalSessionId = confirmed.canonical.sessionId;
      get().selectSession(conversationId, canonicalSessionId);
      get().selectTab(conversationId, input.tabId);
      return confirmed;
    })();

    controlFlights.set(flightKey, operation);
    try {
      return await operation;
    } finally {
      if (controlFlights.get(flightKey) === operation) controlFlights.delete(flightKey);
    }
  },

  startStream: async (sessionId, tabId, width, height) => {
    const size = { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
    const key = `${sessionId}:${tabId}`;
    const previous = streamSizes.get(key);
    if (previous && previous.width === size.width && previous.height === size.height) return;
    streamSizes.set(key, size);
    await browserWorkerScreencastStart(sessionId, tabId, size.width, size.height);
  },

  stopStream: async (sessionId, tabId) => {
    streamSizes.delete(`${sessionId}:${tabId}`);
    await browserWorkerScreencastStop(sessionId, tabId);
  },

  sendMouse: async (sessionId, tabId, input) => {
    await browserWorkerSendMouse({ sessionId, tabId, ...input });
  },

  sendWheel: async (sessionId, tabId, x, y, deltaX, deltaY) => {
    await browserWorkerSendWheel({ sessionId, tabId, x, y, deltaX, deltaY });
  },

  sendKey: async (sessionId, tabId, kind, key, code, modifiers) => {
    await browserWorkerSendKey({ sessionId, tabId, kind, key, code, modifiers });
  },

  insertText: async (sessionId, tabId, text) => {
    await browserWorkerInsertText(sessionId, tabId, text);
  },
}));

// Keep device id resolution close to the browser dock: same account command.
export async function resolveBrowserDeviceId(): Promise<string> {
  const result = (await api.accountGetDeviceId()) as unknown as {
    deviceId?: string;
    device_id?: string;
  };
  return result.deviceId ?? result.device_id ?? '';
}
