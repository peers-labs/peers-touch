import { useEffect, useRef, useState } from 'react';
import { AgentAvatar, Avatar, AvatarEdit, BrandMark, Button, Dialog, Field, FilePicker, Icon, PasswordField, QrCode, Segmented, Select, Spin, TextField } from '@peers-touch/ui';
import { larkBotAvatarMaximumBytes } from './lark-binding.avatar';
import { larkBindingCopy } from './lark-binding.copy';
import type { LarkBindingAction, LarkBindingSurfaceProps } from './lark-binding.types';
import './lark-binding.css';

/** Complete presentation; hosts own jobs, credentials, validation and external navigation. */
export function LarkBindingSurface({ model: m, intents: i, locale }: LarkBindingSurfaceProps) {
  const t = larkBindingCopy[locale];
  const replacing = m.purpose === 'replace';
  const accountReady = m.phase === 'account_ready';
  const direct = m.entry === 'direct' || replacing;
  const accountLocked = !direct && !accountReady;
  const disabled = !!m.busy || accountLocked;
  const loginPending = ['wait_scan', 'phone_confirm', 'account_loading'].includes(m.phase);
  const entry = (m.phase === 'form' || loginPending) && !direct;
  const form = m.phase === 'form' || accountReady || loginPending;
  const scanning = m.phase === 'wait_scan';
  const [qrOpen, setQrOpen] = useState(false);
  const qrDismissed = useRef(false);
  const hideQr = () => { qrDismissed.current = true; setQrOpen(false); };
  const companionVisible = qrOpen && (loginPending || entry);
  const loginRef = useRef<HTMLButtonElement>(null);
  const qrBackRef = useRef<HTMLButtonElement>(null);
  const hadQr = useRef(false);

  useEffect(() => {
    if (companionVisible) {
      // The compact companion covers the form, so its hidden trigger cannot
      // retain keyboard focus. Wide windows keep the original focus.
      const trigger = loginRef.current;
      if (trigger && trigger.ownerDocument.defaultView?.getComputedStyle(trigger).visibility === 'hidden') {
        qrBackRef.current?.focus({ preventScroll: true });
      }
      hadQr.current = true;
    } else if (hadQr.current) {
      if (m.open && (loginPending || entry)) loginRef.current?.focus({ preventScroll: true });
      hadQr.current = false;
    }
  }, [companionVisible, loginPending, entry, m.open]);
  const progressRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const progress = progressRef.current;
    if (progress) progress.scrollTop = progress.scrollHeight;
  }, [m.error, m.steps]);
  // Restoring a saved account does not request a QR card. Once scanning has
  // begun, phone confirmation and account loading keep that same card.
  useEffect(() => {
    if (scanning && !qrDismissed.current) setQrOpen(true);
  }, [scanning]);
  useEffect(() => {
    if (!m.open || (!entry && !loginPending) || (m.error && !loginPending)) {
      qrDismissed.current = false;
      setQrOpen(false);
    }
  }, [m.open, m.error, entry, loginPending]);
  const ready = m.phase === 'ready';
  const stagePhase = m.phase === 'form' ? 'wait_scan' : m.phase;
  const assertion = m.draft.authentication === 'client_assertion';
  const required = accountLocked ? t.loginRequired : m.mode === 'managed'
    ? !m.draft.name.trim() ? t.nameRequired : undefined
    : !m.draft.appId.trim() ? t.appIdRequired
      : direct && !assertion && !m.draft.appSecret ? t.credentialsRequired : undefined;
  const pending = m.busy ? { kind: 'disabled' as const, reason: t.busy } : undefined;
  const accountAvailability = pending ?? (accountLocked ? { kind: 'disabled' as const, reason: t.loginRequired } : undefined);
  const action = (id: LarkBindingAction, label: string, primary = false, reason?: string) => (
    <Button actionId={`lark-binding.${id}`} density="normal"
      emphasis={primary ? 'primary' : 'secondary'}
      execution={primary && m.busy ? 'pending' : 'idle'}
      availability={id === 'close' ? undefined : pending ?? (reason ? { kind: 'disabled', reason } : undefined)}
      onActivate={() => i.onAction(id)}>{label}</Button>
  );
  const recovery = ['failed', 'wait_admin', 'wait_identity', 'expired', 'reauth_required', 'cancelled'].includes(m.phase);
  return (
    <Dialog open={m.open} title={<span className="ptc-lark-binding-title">
      <BrandMark brandId="lark" size={24} />{replacing ? t.replaceTitle : t.title}
    </span>} width={480} closeLabel={t.cancel}
      className={`ptc-lark-binding-dialog ptc-lark-binding-dialog--${!direct && form ? 'account' : form ? 'credentials' : 'result'}`}
      onDismiss={reason => {
        if (reason === 'escape' && companionVisible) hideQr();
        else i.onAction('close');
      }}
      companionWidth={256}
      companion={companionVisible ? <div className="ptc-lark-binding-qr-content" data-phase={m.phase}>

        <div className="ptc-lark-binding-qr-symbol">
          {scanning && m.qrValue ? <QrCode value={m.qrValue} size={192} label={t.wait_scan} />
            : <Spin size="normal" />}
        </div>
        <div className="ptc-lark-binding-stage-copy" aria-live="polite">
          <h3>{t[loginPending ? stagePhase : 'account_loading']}</h3>
          <p>{loginPending ? t[`${stagePhase}Help`] : t.account_loadingHelp}</p>
          {scanning && m.expiresLabel && <small>{m.expiresLabel}</small>}
        </div>
        <Button ref={qrBackRef} actionId="lark-binding.hide-qr" density="normal" emphasis="secondary"
          onActivate={hideQr}>{t.back}</Button>

      </div> : undefined}
      contentStyle={{ flex: 1, overflow: form ? 'auto' : 'hidden' }}
      description={form ? <div className="ptc-lark-binding-tab-band">
        {m.preview && <p className="ptc-lark-binding-preview">{t.preview}</p>}
        {!replacing && m.account && <div className="ptc-lark-binding-account">
          <Avatar name={m.account.name} source={m.account.avatarUrl} size={36} />
          <div><strong title={m.account.name}>{m.account.name}</strong><span title={m.account.tenantName}>{m.account.tenantName}</span></div>
          {action('change-account', t.changeAccount)}
        </div>}
        {!direct && !m.account && <div className="ptc-lark-binding-account">
          <div><strong>{t.account}</strong><span aria-live="polite">
            {loginPending ? t[stagePhase] : t.loginPrompt}
          </span></div>
          <Button ref={loginRef} actionId={`lark-binding.${loginPending ? 'show-qr' : 'begin'}`}
            density="normal" emphasis="secondary"
            availability={(!loginPending || (!qrOpen && !m.qrValue)) ? pending : undefined}
            onActivate={() => {
              qrDismissed.current = false;
              setQrOpen(true);
              if (!loginPending) i.onAction('begin');
            }}>

            {loginPending ? t.viewQr : t.next}
          </Button>
        </div>}
        {replacing ? <p className="ptc-lark-binding-help">{t.replaceHelp}</p>
          : !direct ? <Segmented label={t.method} fullWidth value={m.mode}
          options={[{ value: 'managed', label: t.managed, availability: accountAvailability },
            { value: 'existing', label: t.existing, availability: accountAvailability }]}
          onValueChange={i.onMode} /> : undefined}
      </div> : undefined}
      footer={<div className="ptc-lark-binding-actions">
        <div>{!replacing && form && !direct ? action('direct', t.direct, false, accountLocked ? t.loginRequired : undefined)
          : (!entry && !replacing && !accountReady) && action('back', t.back)}</div>
        <div className="ptc-lark-binding-action-end">
          {action('close', t.cancel)}
          {loginPending && m.preview ? action('preview-advance', t.previewAdvance)
            : form ? action(!direct ? 'continue' : m.validation?.valid ? 'connect' : 'check',
            !direct ? m.mode === 'managed' ? t.continue : t.check
              : m.validation?.valid ? replacing ? t.replace : t.connect : t.check,
              !accountReady && !!m.validation?.valid, required)
            : ready ? action('connect', t.connect, true)
            : recovery ? action('retry', m.phase === 'expired' ? t.refresh
              : m.phase === 'reauth_required' ? t.reauthorize : t.retry)
            : m.preview ? action('preview-advance', t.previewAdvance, true) : null}
        </div>
      </div>}>
      <section className="ptc-lark-binding" data-ui-surface="lark-binding" data-phase={m.phase}
        data-mode={m.mode} data-authentication={m.draft.authentication}>
        {m.preview && !form && <p className="ptc-lark-binding-preview">{t.preview}</p>}
        {form ? <>
          <div className="ptc-lark-binding-fields">
            {!direct && m.mode === 'managed' && <div className="ptc-lark-binding-app">
              <div className="ptc-lark-binding-app-identity">
                <AvatarEdit className="ptc-lark-binding-bot-avatar" label={t.uploadAvatar}
                  title={accountLocked ? t.loginRequired : t.uploadAvatar} action={
                    <FilePicker iconOnly iconId="edit" label={t.uploadAvatar} accept="image/png,image/jpeg"
                      maximumBytes={larkBotAvatarMaximumBytes} disabled={disabled}
                      onFiles={i.onAvatarFiles} onRejected={i.onAvatarRejected} />
                  }>
                  <AgentAvatar name={m.draft.name || t.botAvatar} source={m.draft.avatarDataUrl || undefined} size={64} />
                </AvatarEdit>
                <Field label={t.name} required>
                  <TextField autoFocus={!accountLocked} aria-label={t.name} value={m.draft.name}
                    placeholder={t.namePlaceholder} availability={accountAvailability}
                    onValueChange={value => i.onField('name', value)} />
                </Field>
              </div>
              <div className="ptc-lark-binding-avatar-help">
                <small>{t.avatarOptional}</small>
                {m.draft.avatarDataUrl && <Button actionId="lark-binding.default-avatar" density="compact" emphasis="secondary"
                  availability={accountAvailability} onActivate={() => i.onField('avatarDataUrl', '')}>{t.useDefaultAvatar}</Button>}
              </div>
            </div>}
            {m.mode === 'existing' && <Field label={direct ? t.appId : t.chooseApp} required>
              {!direct ? <Select label={t.chooseApp} value={m.draft.appId} disabled={disabled}
                options={[{ value: '', label: t.chooseApp }, ...(m.applications ?? []).map(app => ({ value: app.appId, label: app.name }))]}
                onValueChange={value => { if (typeof value === 'string') i.onField('appId', value); }} />
                : <TextField autoFocus aria-label={t.appId} value={m.draft.appId}
                placeholder={t.appIdPlaceholder} autoComplete="off" spellCheck={false} disabled={m.busy}
                onValueChange={value => i.onField('appId', value)} />}
            </Field>}
            {direct && <Field label={t.auth} description={assertion ? t.assertionHelp : t.secretHelp}>
              <Select label={t.auth} value={m.draft.authentication} disabled={m.busy}
                options={[{ value: 'app_secret', label: t.secret }, { value: 'client_assertion', label: t.assertion }]}
                onValueChange={value => { if (value === 'app_secret' || value === 'client_assertion') i.onField('authentication', value); }} />
            </Field>}
            {direct && !assertion && <Field label={t.appSecret} required>
              <PasswordField aria-label={t.appSecret} value={m.draft.appSecret} disabled={m.busy}
                autoComplete="off" revealLabels={{ show: t.show, hide: t.hide }}
                onValueChange={value => i.onField('appSecret', value)} />
            </Field>}
            {direct && assertion && <div className="ptc-lark-binding-service">
              <span>{t.service}</span>
              <strong>{m.serviceIdentity?.name ?? t.serviceMissing}</strong>
              <p>{t.serviceHelp}</p>
              {action('identity-help', t.requirements)}
            </div>}
          </div>
          {!direct && !m.error && <p className="ptc-lark-binding-help">
            {accountLocked ? t.loginRequired : m.mode === 'existing' && !m.applications?.length ? t.noApps
              : m.mode === 'managed' && m.assertionEnabled && !m.stationAssertionConfigured ? t.setupByAdmin
                : m.mode === 'managed' ? t.managedHelp : t.autoAuth}
          </p>}
          {accountReady && m.mode === 'managed' && m.assertionEnabled && !m.stationAssertionConfigured && action('identity-help', t.requirements)}
          {m.validation && <div className="ptc-lark-binding-notice" role="status">
            <Icon iconId={m.validation.valid ? 'check' : 'warning'} size={16} />
            <div><strong>{m.validation.valid ? t.checked : t.repair}</strong><p>{m.validation.detail}</p></div>
          </div>}
        </> : <div className="ptc-lark-binding-stage">
          {!m.appIdentity && <div className="ptc-lark-binding-stage-symbol">
            {['provisioning', 'wait_admin'].includes(m.phase) ? <Spin size="normal" />
              : <Icon iconId={ready ? 'check' : m.phase === 'wait_identity' ? 'shield-check' : 'warning'} size={28} />}
          </div>}
          <div className="ptc-lark-binding-stage-copy" aria-live="polite">
            <h3>{t[stagePhase]}</h3>
            <p>{t[`${stagePhase}Help`]}</p>
            {scanning && m.expiresLabel && <small>{m.expiresLabel}</small>}
          </div>
          {m.appIdentity && <div className="ptc-lark-binding-identity">
            <AgentAvatar name={m.appIdentity.name} source={m.appIdentity.avatarUrl} size={44} />
            <strong title={m.appIdentity.name}>{m.appIdentity.name}</strong>
            <code>{m.appIdentity.appId}</code>
          </div>}
          <div ref={progressRef} className="ptc-lark-binding-progress-region" tabIndex={0} aria-label={t.check}>
          {m.steps?.length ? <ol className="ptc-lark-binding-progress" aria-label={t.check}>
            {m.steps.map(step => <li key={step.id} data-state={step.state}>
              <span>{step.state === 'active' ? <Spin size="small" />
                : <Icon iconId={step.state === 'complete' ? 'check' : step.state === 'failed' ? 'warning' : 'clock'} size={14} />}</span>
              <span>{step.label}</span>
            </li>)}
          </ol> : null}
          {m.error && <p className="ptc-lark-binding-error" role="alert">{m.error}</p>}
          </div>
          {m.consoleUrl && action('console', t.console)}
        </div>}
        {form && m.error && <p className="ptc-lark-binding-error" role="alert">{m.error}</p>}
      </section>
    </Dialog>
  );
}
