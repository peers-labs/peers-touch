// settings runtime — owns the small, cross-section settings state that the
// Settings page needs *synchronously* on first paint.
//
// Session-scoped: bootstrap runs on the authenticated-actor edge and teardown
// runs on logout/actor switch. Identity-scoped personalization (L2: language,
// chat shortcut, provider list filter) is read per actor and reset to
// identity-independent defaults on teardown, so a shared device never shows
// one actor's personalization to the next sign-in.
//
// Specifically:
//   • activeAccount snapshot (drives the Security section's "Set PIN /
//     Change PIN" affordance — we don't want a round-trip on first
//     click). Refreshed on bootstrap and when the session changes.
//   • agents list (used by the General tab; small payload, mirrors the
//     existing `loadAgents` action on `useSettingsStore`).
//   • actor personalization such as Provider list filtering and the chat
//     screenshot shortcut, loaded before the Settings page becomes visible.
//
// Heavier per-section data (statistics, tools, search providers) is
// loaded lazily by individual sections via `kernel/usePrefetch`,
// scheduled onto the `pages:prewarm` idle window. That keeps the boot
// path lean while still warming sections before the user clicks them.

import { useSettingsStore } from '../store/settings';
import { eventBus } from '../kernel/events/bus';
import { EVENT } from '../kernel/events/catalog';
import { capturePersonalizationScope } from './personalization';
import type { RuntimeDescriptor } from '../kernel/runtime';
import {
  applyPersonalizedLanguage,
  resetPersonalizedLanguage,
} from '../i18n';

let subscriptions: Array<() => void> = [];
let hookReconcileTimer: ReturnType<typeof setInterval> | null = null;
const HOOK_RECONCILE_INTERVAL_MS = 60_000;

export const settingsRuntime: RuntimeDescriptor = {
  id: 'settings',
  scope: 'session',
  install(): void {
    if (subscriptions.length) return;
    const refresh = () => {
      if (capturePersonalizationScope()) void useSettingsStore.getState().loadHooks();
    };
    subscriptions = [
      eventBus.subscribe(EVENT.AGENT_TOPIC_PROJECTION_INVALIDATED, event => {
        const scope = capturePersonalizationScope();
        if (scope && event.actorPtid === scope.actorPtid && event.stationPeerId === scope.stationPeerId &&
          event.sessionEpoch === scope.sessionEpoch) refresh();
      }),
      eventBus.subscribe(EVENT.AGENT_TURN_STREAM_EVENT, event => {
        const scope = capturePersonalizationScope();
        if (scope && event.ptid === scope.actorPtid &&
          ['tool_approval_required', 'tool_approval_decision', 'tool_result'].includes(event.event)) refresh();
      }),
      eventBus.subscribe(EVENT.AGENT_HOOK_RUN_INVALIDATED, event => {
        const scope = capturePersonalizationScope();
        if (scope && event.actorPtid === scope.actorPtid && event.stationPeerId === scope.stationPeerId &&
          event.sessionEpoch === scope.sessionEpoch) refresh();
      }),
      eventBus.subscribe(EVENT.REALTIME_RESYNC, refresh),
      eventBus.subscribe(EVENT.OAUTH_CONNECTIONS_CHANGED, refresh),
    ];
    hookReconcileTimer = setInterval(refresh, HOOK_RECONCILE_INTERVAL_MS);
  },
  teardown(): void {
    subscriptions.forEach(unsubscribe => unsubscribe());
    subscriptions = [];
    if (hookReconcileTimer !== null) {
      clearInterval(hookReconcileTimer);
      hookReconcileTimer = null;
    }
    // Logout / actor switch must not leave one actor's personalization
    // visible to the next sign-in on this device.
    useSettingsStore.getState().resetPersonalization();
    void resetPersonalizedLanguage();
  },
  async bootstrap(actorPtid): Promise<void> {
    const store = useSettingsStore.getState();
    const loads = [
      store.refreshActiveAccount(),
      store.loadAgents(),
      store.loadChatPreferences(),
      store.loadProviderPreferences(),
    ];
    if (actorPtid) {
      loads.push(applyPersonalizedLanguage());
    }
    await Promise.allSettled(loads);
    if (actorPtid) await store.loadHooks();
  },
  async reconcile(): Promise<void> {
    const store = useSettingsStore.getState();
    await Promise.allSettled([
      store.refreshActiveAccount(),
      store.loadAgents(),
      store.loadChatPreferences(),
      store.loadProviderPreferences(),
    ]);
    await store.loadHooks();
  },
};
