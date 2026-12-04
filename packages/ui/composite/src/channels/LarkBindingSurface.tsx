import { useCallback, useEffect, useState } from 'react';
import { Button, Dialog, Field, Icon, PasswordField, Popover, QrCode, Segmented, Select, Spin, TextField } from '@peers-touch/ui';
import { larkBindingCopy } from './lark-binding.copy';
import type { LarkBindingAction, LarkBindingSurfaceProps } from './lark-binding.types';
import './lark-binding.css';

/** Complete presentation; hosts own jobs, credentials, validation and external navigation. */
export function LarkBindingSurface({ model: m, intents: i, locale }: LarkBindingSurfaceProps) {
  const t = larkBindingCopy[locale];
  const replacing = m.purpose === 'replace';
  const accountReady = m.phase === 'account_ready';
  const direct = m.entry === 'direct' || replacing;
  const loginPending = ['wait_scan', 'phone_confirm', 'account_loading'].includes(m.phase);
  const entry = (m.phase === 'form' || loginPending) && !direct;
  const form = m.phase === 'form' || accountReady || loginPending;
  const scanning = m.phase === 'wait_scan';
  const [qrOpen, setQrOpen] = useState(loginPending);
  const [dialogAnchor, setDialogAnchor] = useState<HTMLElement | null>(null);
  const bindDialogAnchor = useCallback((node: HTMLElement | null) => {
    setDialogAnchor(node?.closest<HTMLElement>('[role="dialog"]') ?? null);
  }, []);
  useEffect(() => {
    if (!m.open || (!entry && !loginPending) || (m.error && !loginPending)) setQrOpen(false);
  }, [m.open, m.error, entry, loginPending]);
  const ready = m.phase === 'ready';
  const stagePhase = m.phase === 'form' ? 'wait_scan' : m.phase;
  const assertion = m.draft.authentication === 'client_assertion';
  const required = entry ? undefined : m.mode === 'managed'
    ? !m.draft.name.trim() ? t.nameRequired : undefined
    : !m.draft.appId.trim() ? t.appIdRequired
      : direct && !assertion && !m.draft.appSecret ? t.credentialsRequired : undefined;
  const pending = m.busy ? { kind: 'disabled' as const, reason: t.busy } : undefined;
  const action = (id: LarkBindingAction, label: string, primary = false, reason?: string) => (
    <Button actionId={`lark-binding.${id}`} density="normal"
      emphasis={primary ? 'primary' : 'quiet'}
      execution={primary && m.busy ? 'pending' : 'idle'}
      availability={id === 'close' ? undefined : pending ?? (reason ? { kind: 'disabled', reason } : undefined)}
      onActivate={() => i.onAction(id)}>{label}</Button>
  );
  const recovery = ['failed', 'wait_admin', 'wait_identity', 'expired', 'reauth_required', 'cancelled'].includes(m.phase);
  return (
    <Dialog open={m.open} title={replacing ? t.replaceTitle : t.title} width={480} closeLabel={t.cancel}
      className={`ptc-lark-binding-dialog ptc-lark-binding-dialog--${entry ? 'login' : accountReady ? 'account' : form ? 'credentials' : 'result'}`}
      onDismiss={() => i.onAction('close')}
      contentStyle={{ flex: 1, scrollbarGutter: 'stable' }}
      description={form && (m.preview || replacing || accountReady) ? <div className="ptc-lark-binding-tab-band">
        {m.preview && <p className="ptc-lark-binding-preview">{t.preview}</p>}
        {replacing ? <p className="ptc-lark-binding-help">{t.replaceHelp}</p>
          : accountReady ? <Segmented label={t.method} fullWidth value={m.mode}
          options={[{ value: 'managed', label: t.managed, availability: pending },
            { value: 'existing', label: t.existing, availability: pending }]}
          onValueChange={i.onMode} /> : undefined}
      </div> : undefined}
      footer={<div className="ptc-lark-binding-actions">
        <div>{(!entry && !replacing) && action('back', t.back)}</div>
        <div className="ptc-lark-binding-action-end">
          {action('close', t.cancel)}
          {entry && !loginPending ? action('direct', t.direct)
            : loginPending ? null
            : form ? action(accountReady ? 'continue' : m.validation?.valid ? 'connect' : 'check',
            accountReady ? m.mode === 'managed' ? t.continue : t.check
              : m.validation?.valid ? replacing ? t.replace : t.connect : t.check, true, required)
            : ready ? action('connect', t.connect, true)
            : recovery ? action('retry', m.phase === 'expired' ? t.refresh
              : m.phase === 'reauth_required' ? t.reauthorize : t.retry, true)
            : m.preview ? action('preview-advance', t.previewAdvance, true) : null}
        </div>
      </div>}>
      <section ref={bindDialogAnchor} className="ptc-lark-binding" data-ui-surface="lark-binding" data-phase={m.phase}
        data-mode={m.mode} data-authentication={m.draft.authentication}>
        {m.preview && !form && <p className="ptc-lark-binding-preview">{t.preview}</p>}
        {form ? <>
          {(entry || loginPending) && <div className="ptc-lark-binding-account">
            <div><strong>{t.account}</strong><span aria-live="polite">
              {loginPending ? t[stagePhase] : t.loginPrompt}
            </span></div>
            <Popover placement="right-bottom" positionAnchor={dialogAnchor} label={t.wait_scan} className="ptc-lark-binding-qr"
              open={qrOpen} onOpenChange={setQrOpen} content={
                <div className="ptc-lark-binding-qr-content" data-phase={m.phase}>
                  <div className="ptc-lark-binding-qr-symbol">
                    {scanning && m.qrValue ? <QrCode value={m.qrValue} size={192} label={t.wait_scan} />
                      : <Spin size="normal" />}
                  </div>
                  <div className="ptc-lark-binding-stage-copy" aria-live="polite">
                    <h3>{t[stagePhase]}</h3><p>{t[`${stagePhase}Help`]}</p>
                    {scanning && m.expiresLabel && <small>{m.expiresLabel}</small>}
                  </div>
                  {m.appIdentity && <div className="ptc-lark-binding-identity">
                    <strong>{m.appIdentity.name}</strong><code>{m.appIdentity.appId}</code>
                  </div>}
                  {m.preview && loginPending && action('preview-advance', t.previewAdvance)}
                </div>
              }>
              <Button actionId={`lark-binding.${loginPending ? 'show-qr' : 'begin'}`}
                density="normal" emphasis="primary"
                availability={!loginPending ? pending : undefined}
                onActivate={() => { if (!loginPending) i.onAction('begin'); }}>
                {loginPending ? t.viewQr : t.next}
              </Button>
            </Popover>
          </div>}
          {accountReady && m.account && <div className="ptc-lark-binding-account">
            <div><strong>{m.account.name}</strong><span>{m.account.tenantName}</span></div>
            {action('change-account', t.changeAccount)}
          </div>}
          <div className="ptc-lark-binding-fields">
            {!entry && m.mode === 'managed' && <Field label={t.name} required>
              <TextField autoFocus aria-label={t.name} value={m.draft.name}
                placeholder={t.namePlaceholder} disabled={m.busy}
                onValueChange={value => i.onField('name', value)} />
            </Field>}
            {!accountReady && <Field label={t.platform}>
              <Select label={t.platform} value={m.draft.platform} disabled={m.busy || loginPending}
                options={[{ value: 'feishu', label: t.feishu }, { value: 'lark', label: t.lark }]}
                onValueChange={value => { if (value === 'feishu' || value === 'lark') i.onField('platform', value); }} />
            </Field>}
            {!entry && m.mode === 'existing' && <Field label={accountReady ? t.chooseApp : t.appId} required>
              {accountReady ? <Select label={t.chooseApp} value={m.draft.appId} disabled={m.busy}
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
          {entry && <p className="ptc-lark-binding-help">{t.loginHelp}</p>}
          {accountReady && <p className="ptc-lark-binding-help">
            {m.mode === 'existing' && !m.applications?.length ? t.noApps
              : m.mode === 'managed' && m.assertionEnabled && !m.stationAssertionConfigured ? t.setupByAdmin : t.autoAuth}
          </p>}
          {accountReady && m.mode === 'managed' && m.assertionEnabled && !m.stationAssertionConfigured && action('identity-help', t.requirements)}
          {m.validation && <div className="ptc-lark-binding-notice" role="status">
            <Icon iconId={m.validation.valid ? 'check' : 'warning'} size={16} />
            <div><strong>{m.validation.valid ? t.checked : t.repair}</strong><p>{m.validation.detail}</p></div>
          </div>}
        </> : <div className="ptc-lark-binding-stage">
          <div className="ptc-lark-binding-stage-symbol">
            {['provisioning', 'wait_admin'].includes(m.phase) ? <Spin size="normal" />
              : <Icon iconId={ready ? 'check' : m.phase === 'wait_identity' ? 'shield-check' : 'warning'} size={28} />}
          </div>
          <div className="ptc-lark-binding-stage-copy" aria-live="polite">
            <h3>{t[stagePhase]}</h3>
            <p>{t[`${stagePhase}Help`]}</p>
            {scanning && m.expiresLabel && <small>{m.expiresLabel}</small>}
          </div>
          {m.appIdentity && <div className="ptc-lark-binding-identity">
            <strong title={m.appIdentity.name}>{m.appIdentity.name}</strong>
            <code>{m.appIdentity.appId}</code>
          </div>}
          {m.steps?.length ? <ol className="ptc-lark-binding-progress" aria-label={t.check}>
            {m.steps.map(step => <li key={step.id} data-state={step.state}>
              <span>{step.state === 'active' ? <Spin size="small" />
                : <Icon iconId={step.state === 'complete' ? 'check' : step.state === 'failed' ? 'warning' : 'clock'} size={14} />}</span>
              <span>{step.label}</span>
            </li>)}
          </ol> : null}
          {m.consoleUrl && action('console', t.console)}
        </div>}
        {m.error && <p className="ptc-lark-binding-error" role="alert">{m.error}</p>}
      </section>
    </Dialog>
  );
}
