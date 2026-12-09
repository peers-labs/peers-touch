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
} from '../services/desktop_api';
import { api } from '../services/desktop_api';
import { log } from '../utils/logger';
import { useChatStore } from './chat';
import { isAgentDraftKey } from './agentDraft';
import { browserSessionCleanupError, createBrowserSessionLifetime } from './browserSessionLifetime';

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
  setDeviceId: (deviceId: string) => void;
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
    replacement?: { sessionId: string; tabId: string }) => Promise<void>;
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

  setDeviceId: (deviceId) => set({ deviceId }),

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
    const current = () => sessionLifetime.isCurrent(conversationId, epoch);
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
    const session = get().sessionsByConversation[conversationId]?.find(
      (row) => row.handoff?.requestId === requestId,
    );
    if (!session?.handoff) throw new Error('The original browser wait is unavailable. Reload this task.');
    if (action !== 'replace' && !session.live) {
      throw new Error('The original browser is offline. Reconnect its device or select a same-site tab in this task.');
    }
    const meta = await browserWorkerControl({
      sessionId: session.sessionId, conversationId, requestId,
      expectedLeaseVersion: session.leaseVersion ?? 0,
      action, tabId: replacement?.tabId ?? session.handoff.tabId,
      replacementSessionId: replacement?.sessionId,
    });
    await get().initConversation(conversationId, get().deviceId);
    get().selectSession(conversationId, meta.sessionId);
    get().selectTab(conversationId, replacement?.tabId ?? session.handoff.tabId);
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
