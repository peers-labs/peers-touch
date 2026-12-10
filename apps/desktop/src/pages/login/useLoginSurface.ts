import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  authTranslate, type AuthAccount, type AuthAction, type AuthField, type AuthProvider,
  type AuthStation, type AuthSurfaceModel, type AuthSurfaceIntents, type AuthView,
} from '@peers-touch/ui-composite/auth';
import { api } from '../../services/desktop_api';
import { currentGate, parseGateFields } from '../../services/accessGate';
import { isClaimantWaitingStage } from '../../store/loginApproval';
import { loginApprovalActions } from '../../runtimes/loginApprovalRuntime';
import { useLoginController, type LoginPageProps } from './useLoginController';
import type { SessionUser } from './types';
import { avatarAssets, avatarAssetKey } from '../../services/avatarAssets';
import { changeLanguage } from '../../i18n';
import { useStationSuggestions } from './useStationSuggestions';

const emptyDrafts: Record<AuthField, string> = {
  email: '', password: '', name: '', pin: '', confirmPin: '', address: '', inviteCode: '',
};
const stationViews = new Set<AuthView>(['stations', 'station-add', 'station-preview', 'station-added']);

function accountModel(account: SessionUser): AuthAccount {
  const provider = account.provider?.toLowerCase();
  const asset = avatarAssets.getSnapshot(avatarAssetKey({
    identity: account.avatar ?? '', actorPtid: account.actorPtid ?? null,
    localPath: account.avatarLocalPath ?? null,
  }));
  return {
    id: account.accountId ?? '', name: account.name,
    handle: account.email || (account.providerUserId ? `${account.providerUserId}@${provider}` : ''),
    provider: provider === 'google' || provider === 'github' ? provider : 'email',
    hasPin: !!account.hasPin, expired: !account.hasSession, avatarUrl: asset?.src ?? undefined,
  };
}

/** Adapts the existing identity/gate pipeline to the shared presentation. */
export function useLoginSurface(props: LoginPageProps) {
  const c = useLoginController(props);
  const { i18n, t: runtimeTranslate } = useTranslation('auth');
  const language = i18n.language?.startsWith('zh') ? 'zh' : 'en';
  const t = authTranslate(language);
  const [drafts, setDrafts] = useState(emptyDrafts);
  const [stationView, setStationView] = useState<AuthView | null>(null);
  const [candidate, setCandidate] = useState<AuthStation>();
  const [probeCandidates, setProbeCandidates] = useState<AuthStation[]>([]);
  const checkedStationInput = useRef('');
  const checkedStationSeed = useRef<string | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [notice, setNotice] = useState<AuthSurfaceModel['notice']>();
  const [focus, setFocus] = useState({ target: 'heading', sequence: 0 });
  const previousOAuthProvider = useRef<string | null>(null);
  const nextViewFocus = useRef<string | null>(null);
  const stationOrigin = useRef<{ view: AuthView; accountId?: string }>({ view: 'signin' });
  const stationChanged = useRef(false);
  const firstStation = c.gateStage === 'station_setup';
  const approvedWaiting = isClaimantWaitingStage(c.claimant);
  const stations: AuthStation[] = c.stationRegistry.entries.flatMap(entry => entry.routes.map(route => ({
    id: entry.station_peer_id, name: entry.display_name || t('chooseStation'),
    routeId: route.route_id, address: route.endpoint_origin, online: route.health === 'available',
  })));
  const suggestionCatalog = useStationSuggestions(JSON.stringify([
    c.stationRegistry.activeStationPeerId, c.stationRegistry.entries,
  ]));
  const station = stations.find(s => s.id === c.stationRegistry.activeStationPeerId
    && s.routeId === c.stationRegistry.entries.find(e => e.station_peer_id === s.id)?.active_route_id);
  const currentAccount = c.loginState === 'logged_out' || c.loginState === 'pin_recovery_auth'
    ? c.expiredAccount ?? c.selectedAccount : c.selectedAccount;
  const accounts = c.visibleAccounts.length ? c.visibleAccounts : c.welcomeUser.accountId ? [c.welcomeUser] : [];
  useSyncExternalStore(avatarAssets.subscribe, () =>
    [...accounts, ...(currentAccount ? [currentAccount] : [])].map(account =>
      avatarAssets.getSnapshot(avatarAssetKey({
        identity: account.avatar ?? '', actorPtid: account.actorPtid ?? null,
        localPath: account.avatarLocalPath ?? null,
      }))?.src ?? '').join('\n'), () => '');
  useEffect(() => {
    for (const account of [...accounts, ...(currentAccount ? [currentAccount] : [])]) {
      if (account.avatar) avatarAssets.request({
        identity: account.avatar, actorPtid: account.actorPtid ?? null,
        localPath: account.avatarLocalPath ?? null,
      });
    }
  }, [accounts, currentAccount]);
  const view: AuthView = !c.stationRegistry.hydrated ? 'registry'
    : approvedWaiting ? 'approval'
    : stationView ?? (firstStation ? 'station-add'
      : c.gateDecision ? 'invite'
      : c.loginState === 'account_picker' || c.loginState === 'welcome_back' ? 'accounts'
      : c.loginState === 'pin_entry' ? 'pin'
      : c.loginState === 'relink_pin' ? 'relink-pin'
      : c.loginState === 'set_pin' || c.loginState === 'pin_recovery_new_pin' ? 'set-pin' : 'signin');
  const moveFocus = (target: string) => setFocus(f => ({ target, sequence: f.sequence + 1 }));
  const error = (key: string, detail?: string, target?: string) => {
    setNotice({ key, detail, tone: 'error' });
    if (target) moveFocus(target);
  };

  useEffect(() => {
    setDrafts(d => ({ ...d, pin: '', confirmPin: '',
      ...(c.expiredAccount ? { email: c.expiredAccount.email ?? '' } : {}) }));
    setNotice(current => current?.key === 'stationChanged' && view === 'signin' ? current : undefined);
    const target = nextViewFocus.current ?? (view === 'signin' && c.expiredAccount
      ? c.tab === 'email' ? 'password' : `provider.${c.expiredAccount.provider?.toLowerCase()}`
      : ['pin', 'relink-pin', 'set-pin'].includes(view) ? 'pin'
      : view === 'invite' ? 'inviteCode' : view === 'station-add' ? 'address' : 'heading');
    nextViewFocus.current = null;
    setFocus(f => ({ target, sequence: f.sequence + 1 }));
    // View changes clear sensitive PINs; Station navigation retains email/address drafts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, c.expiredAccount?.accountId]);

  useEffect(() => {
    if (!c.connectProvider) {
      const previous = previousOAuthProvider.current;
      previousOAuthProvider.current = null;
      if (previous && view === 'signin' && c.authState === 'idle') {
        setFocus(f => ({ target: `provider.${previous}`, sequence: f.sequence + 1 }));
      }
      return;
    }
    previousOAuthProvider.current = c.connectProvider.id;
    const target = c.authState === 'error' ? `provider.${c.connectProvider.id}`
      : ['opening', 'waiting'].includes(c.authState) ? `cancel.${c.connectProvider.id}` : 'heading';
    setFocus(f => ({ target, sequence: f.sequence + 1 }));
  }, [c.authState, c.connectProvider, view]);

  const perform = async (operation: () => Promise<void>) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setNotice(undefined);
    try { await operation(); }
    catch (failure) { error(stationViews.has(view) ? 'stationError' : 'formError',
      failure instanceof Error ? failure.message : String(failure)); }
    finally { pendingRef.current = false; setPending(false); }
  };
  const returnFromStations = (changed: boolean) => {
    nextViewFocus.current = 'station';
    setStationView(null);
    setProbeCandidates([]);
    if (firstStation) {
      c.setFirstRunProceeded(true);
      c.handleNewAccountLogin();
      setDrafts(d => ({ ...emptyDrafts, address: d.address }));
    } else if (changed) {
      // Native Station switching tears down the old session. Keep saved
      // account links, and require a fresh login for the new Station.
      if (c.loginState.startsWith('pin_recovery')) c.handleRecoveryCancel();
      c.handleNewAccountLogin();
      setNotice({ key: 'stationChanged', tone: 'neutral' });
    }
    moveFocus('station');
  };
  const chooseStation = async (add: boolean) => {
    if (!candidate) return;
    if (!candidate.online) throw new Error(t('offlineReason'));
    const changed = !!station?.id && station.id !== candidate.id;
    stationChanged.current = changed;
    if (add) {
      if (checkedStationSeed.current) await api.stationAdd(checkedStationInput.current, candidate.id, checkedStationSeed.current);
      else await api.stationAdd(checkedStationInput.current, candidate.id);
    }
    const listed = await api.stationList();
    const entry = listed.entries.find(e => e.station_peer_id === candidate.id);
    const route = entry?.routes.find(r => r.route_id === candidate.routeId);
    if (!entry || !route) throw new Error(t('stationError'));
    await c.stationRegistry.selectRoute(entry, route);
    await c.stationRegistry.loadStations();
    if (add || firstStation) {
      setStationView('station-added');
    } else returnFromStations(changed);
  };
  const probeStation = async (input: string, seedId?: string) => {
    const result = seedId ? await api.stationProbe(input, seedId) : await api.stationProbe(input);
    const candidates = result.stations.map(s => ({
      id: s.station_peer_id, routeId: s.route_id, name: s.display_name || t('chooseStation'),
      address: s.endpoint_origin, online: true,
    }));
    if (!candidates.length) throw new Error(t('stationError'));
    checkedStationInput.current = input;
    checkedStationSeed.current = seedId;
    setProbeCandidates(candidates); setCandidate(candidates[0]);
    setStationView(candidates.length === 1 ? 'station-preview' : 'stations');
  };
  const submit = async () => {
    if (['pin', 'relink-pin', 'set-pin'].includes(view)) {
      if (!/^\d{6}$/.test(drafts.pin)) return error('pinInvalid', undefined, 'pin');
      if (view === 'set-pin' && drafts.pin !== drafts.confirmPin) return error('pinMismatch', undefined, 'confirmPin');
      if (view === 'pin') await c.handlePinSubmit(drafts.pin);
      else if (view === 'relink-pin') await c.handleRelinkPinSubmit(drafts.pin);
      else if (c.loginState === 'pin_recovery_new_pin') await c.handleRecoveryNewPinSubmit(drafts.pin);
      else await c.handleSetPinComplete(drafts.pin);
      setDrafts(d => ({ ...d, pin: '', confirmPin: '' }));
      moveFocus('pin');
    } else if (view === 'invite') {
      if (!drafts.inviteCode.trim()) return moveFocus('inviteCode');
      await c.handleSubmitInviteCode(drafts.inviteCode.trim());
    } else {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(drafts.email)) return error('emailInvalid', undefined, 'email');
      if (!drafts.password) return error('passwordInvalid', undefined, 'password');
      await c.handleEmailLogin(drafts.email.trim(), drafts.password);
    }
  };
  const onAction = (action: AuthAction) => {
    if (action === 'toggle-language') { void changeLanguage(language === 'zh' ? 'en' : 'zh-CN'); return; }
    if (action === 'cancel' || action === 'back') {
      if (approvedWaiting) { void loginApprovalActions.cancelClaimant(); return; }
      if (['opening', 'waiting', 'initializing', 'error'].includes(c.authState) && c.connectProvider) {
        c.handleOAuthCancel(); return;
      }
      if (pendingRef.current) return;
      setNotice(undefined);
      if (c.gateDecision) { void perform(c.handleCancelGate); return; }
      if (view === 'station-preview') {
        nextViewFocus.current = probeCandidates.length ? 'address' : `station.${candidate?.id}`;
        setStationView(probeCandidates.length ? 'station-add' : 'stations');
        moveFocus(probeCandidates.length ? 'address' : `station.${candidate?.id}`);
      } else if (view === 'station-added') returnFromStations(stationChanged.current);
      else if (view === 'station-add') { if (!firstStation) setStationView('stations'); }
      else if (view === 'stations') { nextViewFocus.current = 'station'; setStationView(null); moveFocus('station'); }
      else if (c.loginState.startsWith('pin_recovery')) c.handleRecoveryCancel();
      else if (view === 'pin' || view === 'relink-pin' || view === 'set-pin') c.handlePinBack();
      else c.handleBackToWelcome();
      return;
    }
    if (pendingRef.current || ['opening', 'waiting', 'initializing'].includes(c.authState)) return;
    if (action === 'quick' || action === 'email') { c.handleTabChange(action); setNotice(undefined); }
    else if (action === 'other-account') { c.handleNewAccountLogin(); setDrafts(emptyDrafts); }
    else if (action === 'stations') {
      stationOrigin.current = { view, accountId: currentAccount?.accountId };
      setStationView('stations'); setProbeCandidates([]);
    } else if (action === 'add-station' || action === 'edit-station') {
      setStationView('station-add'); setProbeCandidates([]); moveFocus('address');
    } else if (action === 'check-station') void perform(async () => {
      const input = drafts.address.trim();
      if (!input) { error('addressInvalid', undefined, 'address'); return; }
      await probeStation(input);
    });
    else if (action === 'use-station' || action === 'add-confirm') void perform(() => chooseStation(!!probeCandidates.length));
    else if (action === 'remove-station') void perform(async () => {
      const entry = c.stationRegistry.entries.find(e => e.station_peer_id === candidate?.id);
      if (!entry || entry.station_peer_id === c.stationRegistry.activeStationPeerId) return;
      await c.stationRegistry.handleRemove(entry);
      setCandidate(undefined); setStationView('stations');
    });
    else if (action === 'station-continue') returnFromStations(stationChanged.current);
    else if (action === 'forgot-pin') void perform(c.handleForgotPin);
    else if (action === 'retry-providers') void perform(c.retryProviders);
    else if (action === 'skip-pin') void perform(c.handleSkipPin);
    else if (action === 'submit') void perform(submit);
  };
  const intents: AuthSurfaceIntents = {
    onAction,
    onField: (field, value) => { setDrafts(d => ({ ...d, [field]: value })); setNotice(undefined); },
    onAccount: id => {
      const account = c.visibleAccounts.find(a => a.accountId === id)
        ?? (c.welcomeUser.accountId === id ? c.welcomeUser : undefined);
      if (account) void perform(() => c.handleSelectAccount(account));
    },
    onStation: (id, routeId) => {
      if (pendingRef.current) return;
      const chosen = [...probeCandidates, ...stations].find(s => s.id === id && s.routeId === routeId);
      if (chosen) { setCandidate(chosen); setStationView('station-preview'); }
    },
    onStationSuggestion: id => {
      if (pendingRef.current) return;
      const suggestion = suggestionCatalog.suggestions.find(s => s.id === id);
      if (!suggestion) return;
      if (!suggestion.actionable) { error('suggestionUnavailable'); return; }
      setDrafts(d => ({ ...d, address: suggestion.canonicalOrigin }));
      void perform(() => probeStation(suggestion.canonicalOrigin, suggestion.seedId));
    },
    onProvider: (provider: AuthProvider) => {
      const found = c.providers.find(p => p.id === provider);
      if (found && (!c.expiredAccount || accountModel(c.expiredAccount).provider === provider)) void c.handleOAuthConnect(found);
    },
  };
  const gate = c.gateDecision ? currentGate(c.gateDecision) : null;
  const runtimeError = view === 'pin' ? c.pinError : view === 'relink-pin' ? c.relinkPinError
    : view === 'set-pin' ? c.loginState === 'pin_recovery_new_pin' ? c.recoveryNewPinError : c.pinSetError
    : view === 'invite' ? c.gateError : view === 'approval' ? c.claimantError
    : stationViews.has(view) ? c.stationRegistry.error : c.authError || c.emailError || c.providersLoadError;
  const model: AuthSurfaceModel = {
    view, signinMode: c.tab, accounts: accounts.map(accountModel),
    account: currentAccount ? accountModel(currentAccount) : undefined,
    stations: probeCandidates.length && view === 'stations' ? probeCandidates : stations,
    station, stationCandidate: candidate,
    stationSuggestions: probeCandidates.length ? [] : suggestionCatalog.suggestions.map(s => ({
      id: s.id, name: s.displayName, address: s.canonicalOrigin,
      unavailableReason: s.actionable ? undefined : t('suggestionUnavailable'),
    })),
    firstStation, reauth: !!c.expiredAccount,
    drafts, oauth: { provider: c.connectProvider?.id as AuthProvider | undefined, phase: c.authState },
    pending: pending || c.pinLoading || c.pinRevoked || c.relinkPinLoading || c.pinSetLoading
      || c.recoveryNewPinLoading || c.gateLoading || approvedWaiting,
    notice: notice ?? (stationViews.has(view) && suggestionCatalog.error
      ? { key: 'stationError', tone: 'error', detail: suggestionCatalog.error }
      : runtimeError ? { key: view === 'pin' ? 'pinError'
      : c.authError ? 'oauthStationError' : c.providersLoadError ? 'providersUnavailable' : 'formError', tone: 'error', detail: runtimeError } : undefined),
    focus, language, nativeChrome: !props.embedded,
    canGoBack: !pending && (stationViews.has(view) || !!c.expiredAccount || view !== 'signin'
      || c.hasMultipleAccounts || c.hasValidRestoredUser),
    canSkipPin: c.loginState === 'set_pin' && !c.selectedAccount?.hasPin,
    capabilities: { register: false, reset: false, approval: false },
    unavailableProviders: (['google', 'github'] as const).filter(p => !c.providers.some(provider => provider.id === p)),
    providerLoad: { pending: c.providersLoading, error: c.providersLoadError ?? undefined },
    approvalCode: c.claimant?.comparisonCode, approvalBusy: c.claimantBusy,
    invite: gate ? { title: gate.title, description: gate.description,
      placeholder: parseGateFields(gate)[0]?.placeholder ?? t('inviteCode') } : undefined,
    heading: c.loginState === 'pin_recovery_auth' ? {
      title: runtimeTranslate('auth.pin.recovery.authenticating'), description: t('originalProvider'),
    } : c.reauthReason === 'continue' && c.expiredAccount && view === 'signin'
      ? { title: t('reauthTitle'), description: t('originalProvider') } : undefined,
  };
  return { model, intents, t };
}
