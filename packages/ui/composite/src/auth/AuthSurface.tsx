import { useEffect, useRef, type ReactNode } from 'react';
import { Avatar, BrandMark, Button, Field, Icon, PasswordField, Segmented, Spin, TextField } from '@peers-touch/ui';
import type { AuthAction, AuthField, AuthProvider, AuthSurfaceProps } from './auth.types';
import './auth.css';

/** Shared presentation only. Hosts supply identity, drafts, responses and intents. */
export function AuthSurface({ model: m, intents: i, t, brand, feedback }: AuthSurfaceProps) {
  const root = useRef<HTMLElement>(null);
  const busy = ['opening', 'waiting', 'initializing'].includes(m.oauth.phase);
  const stationView = ['stations', 'station-add', 'station-preview', 'station-added'].includes(m.view);
  const validationFields: Partial<Record<string, AuthField>> = {
    emailInvalid: 'email', passwordInvalid: 'password', nameInvalid: 'name',
    pinInvalid: 'pin', pinMismatch: 'confirmPin', addressInvalid: 'address',
  };
  const invalidField = m.notice && validationFields[m.notice.key];
  const noticeMessage = m.notice ? [m.notice.detail, t(m.notice.key)].filter(Boolean).join(' · ') : '';
  const occurrence = m.notice && !invalidField ? `${m.view}:${m.notice.key}:${m.notice.detail ?? ''}` : undefined;
  const noticeTone = m.notice?.tone;
  const noticeCategory = m.notice?.key === 'providersUnavailable' ? 'function' : 'process';
  useEffect(() => () => { feedback?.resolveNotice('auth.surface.notice'); }, [feedback, occurrence]);
  useEffect(() => {
    if (!occurrence) return;
    feedback?.notify({
      id: 'auth.surface.notice', dedupeKey: occurrence, message: noticeMessage,
      tone: noticeTone === 'error' ? 'danger' : noticeTone === 'success' ? 'success' : 'neutral',
      category: noticeCategory, duration: 0, dismissLabel: t('dismissNotice'),
    });
  }, [feedback, occurrence, noticeMessage, noticeTone, noticeCategory]);
  useEffect(() => {
    if (!m.focus) return;
    const target = m.focus.target;
    const frame = requestAnimationFrame(() => {
      root.current?.querySelector<HTMLElement>(`[data-auth-focus="${target}"]`)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [m.focus?.target, m.focus?.sequence]);
  const availability = busy || m.pending ? { kind: 'disabled' as const, reason: t('authBusy') } : undefined;
  const action = (id: AuthAction, label: string, primary = false, extra?: ReactNode, disabledReason?: string) => (
    <Button actionId={`auth.${id}`} data-auth-focus={id} density="comfortable"
      emphasis={primary ? 'primary' : 'quiet'} fullWidth contentAlign="center"
      availability={id === 'cancel' && m.view === 'approval'
        ? m.approvalBusy ? { kind: 'disabled', reason: t('submitPending') } : undefined
        : availability ?? (disabledReason ? { kind: 'disabled', reason: disabledReason } : undefined)} onActivate={() => i.onAction(id)}>
      <span className="ptc-auth-action-content">{label}{extra}</span>
    </Button>
  );
  const input = (field: AuthField, label: string, placeholder?: string, type = 'text') => {
    const Input = field === 'password' ? PasswordField : TextField;
    return (
    <Field fieldId={`auth-${field}`} label={label}
      description={field === 'password' && m.view === 'signin' ? t('passwordRecoveryHelp') : undefined}
      validation={invalidField === field ? { state: 'invalid', message: t(m.notice!.key) } : undefined}>
      <Input data-auth-focus={field} aria-label={label} type={type} value={m.drafts[field]}
        {...(field === 'password' ? { revealLabels: { show: t('showPassword'), hide: t('hidePassword') } } : {})}
        autoComplete={field === 'password' ? m.view === 'register' ? 'new-password' : 'current-password' : field === 'email' ? 'email' : 'off'}
        placeholder={placeholder} density="comfortable"
        inputMode={field === 'pin' || field === 'confirmPin' ? 'numeric' : field === 'email' ? 'email' : 'text'}
        maxLength={field === 'pin' || field === 'confirmPin' ? 6 : undefined}
        className={field === 'pin' || field === 'confirmPin' ? 'ptc-auth-pin-input' : undefined}
        disabled={m.pending} onValueChange={value => i.onField(field, value)}
        onEnter={() => i.onAction(field === 'address' ? 'check-station' : 'submit')} />
    </Field>
    );
  };
  const hero = {
    accounts: ['accountsTitle', 'accountsHelp'],
    signin: m.reauth ? ['reauthTitle', 'reauthHelp'] : ['signinTitle', 'signinHelp'],
    pin: ['pinTitle', 'pinHelp'], 'relink-pin': ['relinkTitle', 'relinkHelp'],
    'set-pin': ['setPinTitle', 'setPinHelp'], invite: ['inviteTitle', 'inviteHelp'],
    stations: ['stationsTitle', 'stationsHelp'],
    'station-add': m.firstStation ? ['firstTitle', 'firstHelp'] : ['addTitle', 'addHelp'],
    'station-preview': ['previewTitle', 'previewHelp'], 'station-added': ['addedTitle', 'addedHelp'],
    register: ['registerTitle', 'registerHelp'], reset: ['resetTitle', 'resetHelp'],
    approval: ['approvalTitle', 'approvalHelp'], done: ['doneTitle', 'doneHelp'],
    registry: ['registryTitle', 'registryHelp'],
  }[m.view];
  const providerAction = (provider: AuthProvider) => {
    const name = provider === 'google' ? 'Google' : 'GitHub';
    const phase = m.oauth.provider === provider ? m.oauth.phase : 'idle';
    const missing = m.unavailableProviders?.includes(provider);
    const pending = ['opening', 'waiting', 'initializing'].includes(phase) || !!m.providerLoad?.pending;
    const label = t(m.providerLoad?.pending ? 'providersLoading'
      : phase === 'idle' ? 'continueWith' : phase === 'error' ? 'oauthRetry'
      : phase === 'success' ? 'oauthSuccess' : phase, { provider: name });
    const error = phase === 'error';
    const unavailable = m.providerLoad?.pending ? { kind: 'disabled' as const, reason: t('providersLoading') }
      : busy || m.pending || phase === 'success' ? { kind: 'disabled' as const, reason: t('authBusy') }
      : missing ? { kind: 'disabled' as const, reason: t('providersUnavailable') }
      : m.reauth && m.account?.provider !== provider ? { kind: 'disabled' as const, reason: t('originalProvider') } : undefined;
    return (
      <div className="ptc-auth-provider" key={provider} data-auth-provider={provider}
        data-phase={phase} aria-live={m.oauth.provider === provider ? 'polite' : undefined}>
        <Button actionId={`auth.provider.${provider}`} data-auth-focus={`provider.${provider}`}
          className="ptc-auth-provider-button" density="comfortable" fullWidth contentAlign="start"
          availability={unavailable} tone={error ? 'danger' : 'neutral'}
          aria-label={label} aria-describedby={error ? 'auth-notice' : undefined}
          title={error && m.notice ? `${m.notice.detail ?? ''} ${t(m.notice.key)}` : undefined}
          onActivate={() => i.onProvider(provider)}>
          <span className="ptc-auth-provider-content">
            <span className="ptc-auth-provider-icon">
              {pending ? <Spin size="small" /> : phase === 'success' ? <Icon iconId="check" />
                : error ? <Icon iconId="refresh-cw" /> : <BrandMark brandId={provider} size={18} />}
            </span>
            <span className="ptc-auth-truncate">{label}</span>
            <span className="ptc-auth-provider-icon" aria-hidden="true">{phase === 'idle' && !missing && !m.providerLoad?.pending && <Icon iconId="arrow-up-right" size={15} />}</span>
          </span>
        </Button>
        {(['opening', 'waiting', 'initializing', 'error'].includes(phase)) && (
          <Button actionId={`auth.cancel.${provider}`} data-auth-focus={`cancel.${provider}`}
            className="ptc-auth-cancel" density="compact" emphasis="quiet" aria-label={t('cancel')}
            title={t('cancel')} onActivate={() => i.onAction('cancel')}><Icon iconId="close" size={15} /></Button>
        )}
      </div>
    );
  };
  const emailForm = () => (
    <div className="ptc-auth-form">
      {m.view === 'register' && input('name', t('name'), t('namePlaceholder'))}
      {input('email', t('email'), t('emailPlaceholder'), 'email')}
      {m.view !== 'reset' && input('password', t('password'), t('passwordPlaceholder'), 'password')}
      <Button actionId="auth.submit" data-auth-focus="submit" density="comfortable" emphasis="primary" fullWidth
        availability={m.pending ? { kind: 'disabled', reason: t('submitPending') } : availability}
        onActivate={() => i.onAction('submit')}>
        <span className="ptc-auth-action-content">{m.pending ? <><Spin size="small" />{t('submitPending')}</>
          : t(m.view === 'register' ? 'create' : m.view === 'reset' ? 'sendReset' : 'signIn')}</span>
      </Button>
    </div>
  );
  const identity = m.account && (
    <div className="ptc-auth-identity">
      <Avatar name={m.account.name} source={m.account.avatarUrl} size={42} radius={12} />
      <div className="ptc-auth-row-text"><strong title={m.account.name}>{m.account.name}</strong>
        <span title={m.account.handle}>{m.account.handle}</span></div>
    </div>
  );
  const candidate = m.stationCandidate ?? m.station;
  const preview = candidate && (
    <div className="ptc-auth-station-detail">
      <div className="ptc-auth-station-detail-title"><Icon iconId="server" size={20} />
        <strong title={candidate.name}>{candidate.name}</strong><span className="ptc-auth-dot" data-online={candidate.online} /></div>
      <p className="ptc-auth-address" title={candidate.address}>{candidate.address}</p>
      <p className="ptc-auth-detail-help">{t(candidate.online ? 'connectionOnly' : 'offlineReason')}</p>
    </div>
  );
  const suggestions = !!m.stationSuggestions?.length && (
    <div className="ptc-auth-station-list">
      <div className="ptc-auth-list-heading">{t('suggestedStations')}</div>
      {m.stationSuggestions.map(suggestion => <Button key={suggestion.id}
        actionId={`auth.suggestion.${suggestion.id}`} data-auth-focus={`suggestion.${suggestion.id}`}
        className="ptc-auth-station-row" emphasis="quiet" density="comfortable" fullWidth contentAlign="start"
        availability={availability ?? (suggestion.unavailableReason
          ? { kind: 'disabled', reason: suggestion.unavailableReason } : undefined)}
        onActivate={() => i.onStationSuggestion?.(suggestion.id)}>
        <span className="ptc-auth-row-content">
          <span className="ptc-auth-station-symbol"><Icon iconId="server" size={19} /></span>
          <span className="ptc-auth-row-text"><strong title={suggestion.name}>{suggestion.name}</strong>
            <span title={suggestion.address}>{suggestion.address}</span></span>
          <span className="ptc-auth-row-state">{t('check')}</span><Icon iconId="chevron-right" size={15} />
        </span>
      </Button>)}
    </div>
  );
  let body: ReactNode;
  switch (m.view) {
    case 'accounts':
      body = <><div className="ptc-auth-list-heading">{t('savedAccounts')}<span>{m.accounts.length}</span></div>
        <div className="ptc-auth-account-list">
          {m.accounts.map((account, index) => {
            const station = m.stations.find(s => s.id === account.stationId);
            return <Button key={account.id} actionId={`auth.account.${account.id}`} data-auth-focus={`account.${account.id}`}
              className="ptc-auth-account-row" density="comfortable" emphasis="quiet" fullWidth contentAlign="start"
              availability={availability}
              aria-label={`${account.name}, ${station?.name ?? ''}, ${account.expired ? t('expired') : t('unlock')}`}
              onActivate={() => i.onAccount(account.id)}>
              <span className="ptc-auth-row-content">
                <Avatar name={account.name} source={account.avatarUrl} size={38} radius={11} />
                <span className="ptc-auth-row-text"><strong title={account.name}>{account.name}</strong>
                  <span title={[account.handle, station?.name].filter(Boolean).join(' · ')}>
                    {[account.handle, station?.name].filter(Boolean).join(' · ')}</span></span>
                <span className="ptc-auth-row-state">{account.expired ? t('expired') : index === 0 ? t('recent') : ''}</span>
                <Icon iconId="chevron-right" size={15} />
              </span>
            </Button>;
          })}
        </div>
        <div className="ptc-auth-separated">{action('other-account', t('otherAccount'), false, <Icon iconId="arrow-right" size={15} />)}</div>
      </>; break;
    case 'signin':
      body = <>{m.reauth && identity}
        <Segmented label={t('signIn')} fullWidth density="normal" value={m.signinMode}
          options={[{ value: 'quick', label: t('quick'), availability: m.reauth && m.account?.provider === 'email'
            ? { kind: 'disabled', reason: t('originalProvider') } : availability },
          { value: 'email', label: t('emailTab'), availability: m.reauth && m.account?.provider !== 'email'
            ? { kind: 'disabled', reason: t('originalProvider') } : availability }]}
          onValueChange={value => i.onAction(value)} />
        <div className="ptc-auth-login-methods">
          <div className="ptc-auth-method-panel ptc-auth-quick-panel" data-active={m.signinMode === 'quick'}
            aria-hidden={m.signinMode !== 'quick'} inert={m.signinMode !== 'quick'}>
            <div className="ptc-auth-provider-list">{providerAction('google')}{providerAction('github')}</div>
            <div className="ptc-auth-method-help">
              {m.providerLoad?.error ? <>{action('retry-providers', t('reloadProviders'), false, <Icon iconId="refresh-cw" size={15} />)}
                <p>{t('providersRecoveryHelp')}</p></> : <>
                <p>{t('browserAuthorization')}</p>
                {!m.reauth && <p>{t('firstAccountHelp')}</p>}
              </>}
            </div>
          </div>
          <div className="ptc-auth-method-panel" data-active={m.signinMode === 'email'}
            aria-hidden={m.signinMode !== 'email'} inert={m.signinMode !== 'email'}>
            {emailForm()}
          </div>
        </div>
      </>; break;
    case 'register': case 'reset': body = emailForm(); break;
    case 'pin': case 'relink-pin': case 'set-pin':
      body = <>{identity}<div className="ptc-auth-form">
        {input('pin', t('pin'), '••••••', 'password')}
        {m.view === 'set-pin' && input('confirmPin', t('confirmPin'), '••••••', 'password')}
        <Button actionId="auth.submit" density="comfortable" fullWidth emphasis="primary"
          availability={m.pending ? { kind: 'disabled', reason: t('submitPending') } : undefined}
          onActivate={() => i.onAction('submit')}>
          <span className="ptc-auth-action-content">{m.pending ? <><Spin size="small" />{t('submitPending')}</>
            : t(m.view === 'set-pin' ? 'savePin' : 'unlock')}</span>
        </Button>
        {m.view === 'pin' ? <div className="ptc-auth-inline-end">
          <Button actionId="auth.forgot-pin" emphasis="inline" density="compact" onActivate={() => i.onAction('forgot-pin')}>{t('forgotPin')}</Button>
        </div> : <p className="ptc-auth-detail-help">{t('localPin')}</p>}
        {m.view === 'pin' && m.capabilities?.approval !== false && action('approval', t('useDevice'))}
        {m.view === 'set-pin' && m.canSkipPin && action('skip-pin', t('skipPin'))}
      </div></>; break;
    case 'invite':
      body = <div className="ptc-auth-form">
        <strong>{m.invite?.title}</strong><p className="ptc-auth-detail-help">{m.invite?.description}</p>
        {input('inviteCode', t('inviteCode'), m.invite?.placeholder)}
        {action('submit', t('inviteSubmit'), true)}{action('cancel', t('cancel'))}
      </div>; break;
    case 'stations':
      body = <><div className="ptc-auth-station-list">
        {m.stations.map(station => <Button key={`${station.id}:${station.routeId ?? ''}`} actionId={`auth.station.${station.id}.${station.routeId ?? ''}`}
          data-auth-focus={`station.${station.id}`} className="ptc-auth-station-row"
          emphasis="quiet" density="comfortable" fullWidth contentAlign="start"
          availability={availability}
          onActivate={() => i.onStation(station.id, station.routeId)}>
          <span className="ptc-auth-row-content">
            <span className="ptc-auth-station-symbol"><Icon iconId="server" size={19} /></span>
            <span className="ptc-auth-row-text"><strong title={station.name}>{station.name}</strong>
              <span title={station.address}>{station.address}</span></span>
            <span className="ptc-auth-row-state" data-current={m.station?.id === station.id}>
              {m.station?.id === station.id ? <><span className="ptc-auth-dot" />{t('current')}</> : !station.online ? t('offline') : ''}
            </span><Icon iconId="chevron-right" size={15} />
          </span>
        </Button>)}
        {!m.stations.length && <div className="ptc-auth-empty"><Icon iconId="server" size={24} /><strong>{t('emptyStations')}</strong><p>{t('emptyStationsHelp')}</p></div>}
      </div>{suggestions}<div className="ptc-auth-separated">{action('add-station', t('addStation'), false, <Icon iconId="plus" size={16} />)}</div></>; break;
    case 'station-add':
      body = <div className="ptc-auth-form">
        <p className="ptc-auth-detail-help">{t('addressSourceHelp')}</p>
        {input('address', t('address'), 'https://station.example.com')}
        <p className="ptc-auth-detail-help">{t('addressHint')}</p>
        <Button actionId="auth.check-station" density="comfortable" fullWidth emphasis="primary"
          availability={m.pending ? { kind: 'disabled', reason: t('checking') } : undefined}
          onActivate={() => i.onAction('check-station')}>
          <span className="ptc-auth-action-content">{m.pending ? <><Spin size="small" />{t('checking')}</> : t('check')}</span>
        </Button>
        {suggestions}
      </div>; break;
    case 'station-preview':
      body = <>{preview}
        {(m.accounts.length > 0 || m.account) && m.station?.id && candidate?.id
          && candidate.id !== m.station.id && <p className="ptc-auth-detail-help">{t('changeCurrentStation')}</p>}
        {action(m.stations.some(s => s.id === candidate?.id && s.routeId === candidate?.routeId) ? 'use-station' : 'add-confirm',
          t(m.stations.some(s => s.id === candidate?.id) ? 'useStation' : 'addConfirm'), true, undefined,
          candidate?.online === false ? t('offlineReason') : undefined)}
        {!m.stations.some(s => s.id === candidate?.id) && action('edit-station', t('editAddress'))}
        {m.stations.some(s => s.id === candidate?.id) && candidate?.id !== m.station?.id &&
          action('remove-station', t('removeStation'))}
      </>; break;
    case 'station-added':
      body = <>{preview}{action('station-continue', t(m.firstStation ? 'continueSignin' : 'returnSignin'), true)}</>; break;
    case 'approval':
      body = <>{identity}<div className="ptc-auth-approval">
        {m.approvalCode && <><span>{t('comparisonCode')}</span><strong className="ptc-auth-comparison-code">{m.approvalCode}</strong></>}
        {m.pending ? <><Spin size="normal" /><p>{t('approvalWaiting')}</p></>
          : action('approval', t('requestAgain'), true)}
      </div>{action('cancel', t('cancel'))}</>; break;
    case 'done': body = <>{identity}<div className="ptc-auth-done"><Icon iconId="check" size={24} /></div>{action('enter-app', t('enterApp'), true)}</>; break;
    case 'registry': body = <div className="ptc-auth-approval"><Spin size="normal" /></div>; break;
  }
  return (
    <section ref={root} className="ptc-auth-surface" data-ui-surface="auth" data-view={m.view}
      data-native-chrome={m.nativeChrome} data-tauri-drag-region={m.nativeChrome ? 'deep' : undefined}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); i.onAction(busy ? 'cancel' : 'back'); }
      }}>
      <header className="ptc-auth-header">
        <span className="ptc-auth-window-close" data-native={m.nativeChrome} aria-hidden="true" />
        {m.canGoBack !== false && m.view !== 'accounts' && m.view !== 'registry' && !(m.firstStation && m.view === 'station-add') &&
          <Button actionId="auth.back" className="ptc-auth-back" emphasis="quiet" density="compact" leading={<Icon iconId="arrow-left" size={15} />}
            onActivate={() => i.onAction('back')}>{t('back')}</Button>}
      </header>
      <div className="ptc-auth-brand">
        <img className="ptc-auth-brand-logo" src={brand.logoSrc} alt={brand.name} width={96} height={96} />
      </div>
      <div className="ptc-auth-scroll">
        <div className="ptc-auth-main">
          <div className="ptc-auth-hero">
            <h1 tabIndex={-1} data-auth-focus="heading">{m.heading?.title ?? t(hero[0])}</h1>
            <p>{m.heading?.description ?? t(hero[1])}</p>
          </div>
          <div className="ptc-auth-body">{body}</div>
          <span id="auth-notice" className="pt-sr-only">{noticeMessage}</span>
        </div>
      </div>
      <footer className="ptc-auth-footer">
          <Button actionId="auth.language" className="ptc-auth-footer-control" emphasis="quiet" density="compact"
            leading={<Icon iconId="globe" size={15} />} aria-label={m.language === 'zh' ? 'Switch to English' : '切换为中文'}
            onActivate={() => i.onAction('toggle-language')}>{m.language === 'zh' ? 'EN' : '中'}</Button>
          {!stationView && <Button actionId="auth.stations" data-auth-focus="station" emphasis="quiet" density="compact"
            className="ptc-auth-footer-control ptc-auth-footer-station" leading={<Icon iconId="server" size={15} />}
            availability={availability} onActivate={() => i.onAction('stations')}>
            <span className="ptc-auth-footer-station-content">
              <span title={m.station?.name}>{m.station?.name ?? t('chooseStation')}</span>
              {m.station && <span className="ptc-auth-dot" data-online={m.station.online}
                role="img" aria-label={t(m.station.online ? 'connected' : 'offline')} />}
              <Icon iconId="chevron-down" size={13} /></span>
          </Button>}
      </footer>
    </section>
  );
}
