import { useEffect, useReducer } from 'react';
import type {
  AuthAction, AuthField, AuthProvider, AuthSurfaceModel, AuthSurfaceIntents, AuthView,
} from '@peers-touch/ui-composite/auth';
import { authTranslate } from '@peers-touch/ui-composite/auth';

export const authScenarios = [
  ['accounts', '账号选择'], ['signin', '快捷登录'], ['stations', '选择 Station'],
  ['station-add', '添加 Station'], ['first', '首次使用'], ['single', '单个账号'],
  ['long', '长名称'], ['pin', 'PIN 解锁'], ['set-pin', '设置 PIN'],
  ['expired', '过期重登'],
  ['approval', '设备批准'], ['registry', '配置加载'],
  ['relink-pin', 'PIN 重新关联'], ['invite', '邀请码'], ['unavailable', '服务能力限制'],
  ['providers-error', '登录服务读取失败'],
  ['suggestions', 'Station 建议'], ['suggestions-stale', 'Station 建议过期'], ['offline', '离线 Station 管理'],
] as const;
type Scenario = typeof authScenarios[number][0];
interface Driver {
  model: AuthSurfaceModel;
  origin: { view: AuthView; focus: string };
  stationOperation: 'existing' | 'add';
  stationChanged: boolean;
  pinRecovery: boolean;
  pendingKind?: 'station' | 'email' | 'pin' | 'approval' | 'providers';
  pendingSuggestion?: string;
}
type Event = { type: 'action'; action: AuthAction }
  | { type: 'field'; field: AuthField; value: string }
  | { type: 'account' | 'station'; id: string }
  | { type: 'suggestion'; id: string }
  | { type: 'provider'; provider: AuthProvider }
  | { type: 'scenario'; scenario: Scenario }
  | { type: 'response'; response: 'next' | 'success' | 'error' | 'oauth-continue'; failure?: string }
  | { type: 'language' };

function initial(scenario = 'accounts'): Driver {
  const stations = [
    { id: 'home', name: 'Home', address: 'https://home.peers.example', online: true },
    { id: 'studio', name: '工作室', address: 'https://studio.peers.example', online: true },
    { id: 'backup', name: '备用 Station', address: 'https://backup.peers.example', online: false },
  ];
  const accounts = [
    { id: 'shuxian', name: 'shuxian', handle: 'shuxian@github', provider: 'github' as const, hasPin: true },
    { id: 'lin', name: '林', handle: 'lin@example.com', provider: 'google' as const, hasPin: true, expired: true },
  ];
  const model: AuthSurfaceModel = {
    view: 'accounts', signinMode: 'quick', accounts, stations, station: stations[0],
    firstStation: false, reauth: false, language: 'zh', pending: false,
    drafts: { email: '', password: '', name: '', pin: '', confirmPin: '', address: '', inviteCode: '' },
    oauth: { phase: 'idle' },
    capabilities: { register: false, reset: false, approval: false },
  };
  if (scenario === 'single') model.accounts = accounts.slice(0, 1);
  if (scenario === 'offline') model.view = 'stations';
  if (scenario === 'suggestions' || scenario === 'suggestions-stale') {
    model.accounts = []; model.stations = []; model.station = undefined;
    model.firstStation = true; model.view = 'station-add';
    model.stationSuggestions = [
      { id: 'configured', name: '团队 Station', address: 'https://team.peers.example',
        ...(scenario === 'suggestions-stale' ? { unavailableReason: '此建议已过期。请刷新配置，或手动填写地址重新检测。' } : {}) },
    ];
  }
  if (scenario === 'long') {
    model.accounts = [{ ...accounts[0], name: 'shuxian · 产品研发与跨平台体验协作账号', handle: 'shuxian.design.and.engineering@example.com' }, accounts[1]];
    model.stations = [{ ...stations[0], name: 'Home · 跨平台研发与远程协作 Station' }, ...stations.slice(1)];
    model.station = model.stations[0];
  }
  if (scenario === 'first') {
    model.accounts = []; model.stations = []; model.station = undefined;
    model.firstStation = true; model.view = 'station-add';
  } else if (['pin', 'relink-pin', 'set-pin', 'expired', 'approval'].includes(scenario)) {
    model.account = scenario === 'set-pin' ? { ...accounts[0], hasPin: false } : accounts[0];
    model.view = scenario === 'expired' ? 'signin' : scenario as AuthView;
    model.reauth = scenario === 'expired';
    model.canSkipPin = scenario === 'set-pin';
    if (scenario === 'approval') { model.pending = true; model.approvalCode = '482913'; }
  } else if (scenario === 'providers-error') {
    model.view = 'signin';
    model.unavailableProviders = ['google', 'github'];
    model.providerLoad = { pending: false, error: '无法读取登录服务' };
    model.notice = { key: 'providersUnavailable', tone: 'error' };
  } else if (scenario === 'unavailable') {
    model.view = 'signin';
    model.capabilities = { register: false, reset: false, approval: false };
  } else if (scenario === 'invite') {
    model.view = 'invite';
    model.invite = { title: 'Station 访问条件', description: '请输入管理者提供的邀请码。', placeholder: '邀请码' };
  } else if (['signin', 'stations', 'station-add', 'registry'].includes(scenario)) {
    model.view = scenario as AuthView;
  } else if (scenario.startsWith('oauth-')) {
    model.view = 'signin';
    model.oauth = { provider: 'github', phase: scenario.slice(6) as AuthSurfaceModel['oauth']['phase'] };
  }
  return { model, origin: { view: 'accounts', focus: 'station' }, stationOperation: 'add', stationChanged: false, pinRecovery: false,
    pendingKind: scenario === 'approval' ? 'approval' : undefined };
}
function reducer(state: Driver, e: Event): Driver {
  if (e.type === 'scenario') return { ...initial(e.scenario), model: { ...initial(e.scenario).model, language: state.model.language } };
  const d = structuredClone(state), m = d.model;
  const focus = (target: string) => { m.focus = { target, sequence: (m.focus?.sequence ?? 0) + 1 }; };
  const notice = (key: string, tone: 'error' | 'success' | 'neutral' = 'error', detail?: string) => { m.notice = { key, tone, detail }; };
  const move = (view: AuthView, target = 'heading') => {
    m.view = view; m.pending = false; m.notice = undefined; d.pendingKind = undefined;
    m.heading = undefined;
    m.canSkipPin = view === 'set-pin' && !d.pinRecovery && !m.account?.hasPin;
    if (view === 'pin' || view === 'set-pin' || view === 'relink-pin') {
      m.drafts.pin = ''; m.drafts.confirmPin = '';
    }
    if (view !== 'signin') m.oauth = { phase: 'idle' };
    focus(target);
  };
  const continueAfterFreshAuth = () => {
    move(d.pinRecovery ? 'set-pin' : m.account?.hasPin ? 'relink-pin' : 'set-pin', 'pin');
  };
  const returnFromStations = () => {
    const changed = d.stationChanged;
    move(m.firstStation || changed ? 'signin' : d.origin.view, m.firstStation ? 'heading' : d.origin.focus);
    m.firstStation = false;
    if (changed) {
      m.account = undefined; m.reauth = false; d.pinRecovery = false;
      notice('stationChanged', 'neutral');
    }
    d.stationChanged = false;
  };
  if (e.type === 'language' || (e.type === 'action' && e.action === 'toggle-language')) {
    m.language = m.language === 'zh' ? 'en' : 'zh'; return d;
  }
  if (e.type === 'field') { m.drafts[e.field] = e.value; m.notice = undefined; return d; }
  if (e.type === 'account') {
    const account = m.accounts.find(a => a.id === e.id); if (!account) return state;
    m.account = account;
    d.pinRecovery = false; m.reauth = !!account.expired; m.drafts.pin = '';
    move(account.expired ? 'signin' : account.hasPin ? 'pin' : 'set-pin', account.expired ? account.provider === 'email' ? 'email' : `provider.${account.provider}` : 'pin');
    m.signinMode = account.provider === 'email' ? 'email' : 'quick'; return d;
  }
  if (e.type === 'station') {
    const station = m.stations.find(s => s.id === e.id); if (!station) return state;
    m.stationCandidate = station; d.stationOperation = 'existing'; move('station-preview'); return d;
  }
  if (e.type === 'suggestion') {
    const suggestion = m.stationSuggestions?.find(s => s.id === e.id);
    if (!suggestion || suggestion.unavailableReason || m.pending) return state;
    m.drafts.address = suggestion.address;
    d.pendingSuggestion = suggestion.id;
    m.pending = true; d.pendingKind = 'station'; m.notice = undefined; return d;
  }
  const busy = ['opening', 'waiting', 'initializing'].includes(m.oauth.phase);
  if (e.type === 'provider') {
    if (busy || (m.reauth && m.account && m.account.provider !== e.provider)) return state;
    m.oauth = { provider: e.provider, phase: 'opening' }; m.notice = undefined; focus(`cancel.${e.provider}`); return d;
  }
  if (e.type === 'response') {
    if (d.pendingKind === 'providers') {
      m.providerLoad = e.response === 'error' ? { pending: false, error: '无法读取登录服务' } : { pending: false };
      m.unavailableProviders = e.response === 'error' ? ['google', 'github'] : [];
      m.notice = e.response === 'error' ? { key: 'providersUnavailable', tone: 'error' } : undefined;
      m.pending = false; d.pendingKind = undefined;
      focus('provider.google'); return d;
    }
    if (e.response === 'oauth-continue') {
      if (m.oauth.phase !== 'success') return state;
      const provider = m.oauth.provider ?? 'github';
      m.account ??= { id: 'connected', name: 'shuxian', handle: provider === 'github' ? 'shuxian@github' : 'shuxian@example.com',
        provider, hasPin: false };
      m.oauth = { phase: 'idle' }; continueAfterFreshAuth(); return d;
    }
    if (busy || m.oauth.phase === 'error') {
      if (e.response === 'error') {
        m.oauth.phase = 'error'; notice(e.failure ?? 'oauthStationError', 'error', `${m.oauth.provider === 'google' ? 'Google' : 'GitHub'} · ${m.station?.name ?? 'Station'}`);
        focus(`provider.${m.oauth.provider}`);
      } else {
        m.oauth.phase = e.response === 'success' ? 'success'
          : m.oauth.phase === 'opening' ? 'waiting' : m.oauth.phase === 'waiting' ? 'initializing' : 'success';
      }
      return d;
    }
    if (!m.pending && m.view !== 'registry') return state;
    if (m.view === 'registry') { move('station-add', 'address'); m.firstStation = true; return d; }
    m.pending = false;
    if (e.response === 'error') {
      notice(d.pendingKind === 'station' ? 'stationError' : d.pendingKind === 'pin' ? 'pinError' : d.pendingKind === 'approval' ? 'approvalError' : 'formError');
      if (d.pendingKind === 'pin') m.drafts.pin = '';
      focus(d.pendingKind === 'station' ? 'address' : d.pendingKind === 'pin' ? 'pin' : 'email');
    } else if (d.pendingKind === 'station') {
      const suggestion = m.stationSuggestions?.find(s => s.id === d.pendingSuggestion);
      m.stationCandidate = { id: 'new-station', name: suggestion?.name ?? '我的 Station',
        address: /^(ptc1:|peers-touch:\/\/connect#)/.test(m.drafts.address)
          ? 'https://private.peers.example' : m.drafts.address, online: true };
      d.stationOperation = 'add'; move('station-preview');
    } else if (d.pendingKind === 'pin') { d.pinRecovery = false; move('done'); }
    else {
      m.account ??= { id: 'email-connected', name: m.drafts.name || m.drafts.email.split('@')[0],
        handle: m.drafts.email, provider: 'email', hasPin: false };
      continueAfterFreshAuth();
    }
    d.pendingKind = undefined; d.pendingSuggestion = undefined; return d;
  }
  if (e.type !== 'action') return d;
  const a = e.action;
  if (busy && !['cancel', 'back'].includes(a)) return state;
  if (a === 'cancel' || (a === 'back' && (busy || m.oauth.phase === 'error'))) {
    const provider = m.oauth.provider;
    m.oauth = { phase: 'idle' }; m.notice = undefined; m.pending = false;
    if (provider) focus(`provider.${provider}`); else { move('pin', 'approval'); }
    return d;
  }
  if (a === 'back') {
    if (m.view === 'station-preview') move(d.stationOperation === 'add' ? 'station-add' : 'stations', d.stationOperation === 'add' ? 'address' : `station.${m.stationCandidate?.id}`);
    else if (m.view === 'station-added') returnFromStations();
    else if (m.view === 'stations') move(d.origin.view, d.origin.focus);
    else if (m.view === 'station-add') {
      if (!m.firstStation) move('stations', 'add-station');
    } else if (d.pinRecovery) { d.pinRecovery = false; m.reauth = false; move('pin', 'pin'); }
    else if (m.view === 'pin' || m.view === 'set-pin' || m.view === 'relink-pin' || m.reauth) { move('accounts', `account.${m.account?.id}`); m.reauth = false; }
    else if (m.view === 'register' || m.view === 'reset') { move('signin', a === 'back' ? 'email' : 'heading'); m.signinMode = 'email'; }
    else if (m.view === 'approval') move('pin', 'approval');
    else move('accounts', 'other-account');
  } else if (a === 'stations') { d.origin = { view: m.view, focus: 'station' }; d.stationChanged = false; move('stations'); }
  else if (a === 'other-account') {
    m.account = undefined; m.reauth = false; d.pinRecovery = false;
    m.drafts = { email: '', password: '', name: '', pin: '', confirmPin: '', address: '', inviteCode: '' };
    m.signinMode = 'quick'; move('signin');
  }
  else if (a === 'quick' || a === 'email') { m.signinMode = a; m.notice = undefined; if (m.oauth.phase === 'error') m.oauth = { phase: 'idle' }; }
  else if (a === 'register' || a === 'reset') return state;
  else if (a === 'retry-providers') { m.providerLoad = { pending: true }; m.notice = undefined; m.pending = true; d.pendingKind = 'providers'; }
  else if (a === 'add-station') move('station-add', 'address');
  else if (a === 'edit-station') move('station-add', 'address');
  else if (a === 'check-station') {
    try {
      const input = m.drafts.address.trim();
      if (!/^(ptc1:.+|peers-touch:\/\/connect#.+)$/.test(input)) {
        const url = new URL(input);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
      }
      m.drafts.address = input; m.pending = true; d.pendingKind = 'station'; m.notice = undefined;
    } catch { notice('addressInvalid'); focus('address'); }
  } else if (a === 'use-station' || a === 'add-confirm') {
    if (!m.stationCandidate?.online) return state;
    d.stationChanged = !!m.station?.id && m.station.id !== m.stationCandidate.id;
    m.station = m.stationCandidate;
    if (a === 'add-confirm') {
      if (!m.stations.some(s => s.id === m.stationCandidate!.id)) m.stations = [...m.stations, m.stationCandidate];
      m.stationSuggestions = m.stationSuggestions?.filter(s => s.address !== m.stationCandidate?.address);
      move('station-added');
    } else {
      if (m.firstStation) move('station-added');
      else returnFromStations();
    }
  } else if (a === 'remove-station') {
    if (!m.stationCandidate || m.stationCandidate.id === m.station?.id) return state;
    m.stations = m.stations.filter(s => s.id !== m.stationCandidate?.id);
    m.stationCandidate = undefined; move('stations');
  } else if (a === 'station-continue') {
    returnFromStations();
  } else if (a === 'forgot-pin') {
    d.pinRecovery = true; m.reauth = true;
    move('signin', m.account?.provider === 'email' ? 'email' : `provider.${m.account?.provider ?? 'github'}`);
    m.signinMode = m.account?.provider === 'email' ? 'email' : 'quick';
  }
  else if (a === 'skip-pin') {
    if (m.view === 'set-pin' && m.canSkipPin) move('done');
  }
  else if (a === 'approval') { move('approval'); m.pending = true; d.pendingKind = 'approval'; }
  else if (a === 'submit') {
    m.notice = undefined;
    if (m.view === 'pin' || m.view === 'relink-pin' || m.view === 'set-pin') {
      if (!/^\d{6}$/.test(m.drafts.pin)) { notice('pinInvalid'); focus('pin'); return d; }
      if (m.view === 'set-pin' && m.drafts.pin !== m.drafts.confirmPin) { notice('pinMismatch'); focus('confirmPin'); return d; }
      d.pendingKind = 'pin';
    } else if (m.view === 'invite') {
      if (!m.drafts.inviteCode.trim()) { focus('inviteCode'); return d; }
      d.pendingKind = 'email';
    } else {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.drafts.email)) { notice('emailInvalid'); focus('email'); return d; }
      if (!m.drafts.password) { notice('passwordInvalid'); focus('password'); return d; }
      if (m.view === 'register' && !m.drafts.name.trim()) { notice('nameInvalid'); focus('name'); return d; }
      d.pendingKind = 'email';
    }
    m.pending = true;
  }
  return d;
}
export function useAuthPrototype() {
  const scenario = new URLSearchParams(window.location.search).get('state')?.replace(/^auth-/, '') ?? 'accounts';
  const [driver, dispatch] = useReducer(reducer, scenario, initial);
  const intents: AuthSurfaceIntents = {
    onAction: action => dispatch({ type: 'action', action }),
    onField: (field, value) => dispatch({ type: 'field', field, value }),
    onAccount: id => dispatch({ type: 'account', id }),
    onStation: id => dispatch({ type: 'station', id }),
    onStationSuggestion: id => dispatch({ type: 'suggestion', id }),
    onProvider: provider => dispatch({ type: 'provider', provider }),
  };
  // A success supplied explicitly by the review host precedes this short
  // presentation dwell. This timer cannot create a network success.
  useEffect(() => {
    if (driver.model.oauth.phase !== 'success') return;
    const timer = window.setTimeout(() => dispatch({ type: 'response', response: 'oauth-continue' }), 1000);
    return () => window.clearTimeout(timer);
  }, [driver.model.oauth.phase]);
  const t = authTranslate(driver.model.language);
  const model = driver.pinRecovery && driver.model.view === 'signin'
    ? { ...driver.model, heading: { title: t('recoveryAuthTitle'), description: t('originalProvider') } }
    : driver.model;
  return { driver: { ...driver, model }, dispatch, intents };
}
