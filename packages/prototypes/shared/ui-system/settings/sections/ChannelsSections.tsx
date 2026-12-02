/**
 * Channels-group sections (desktop Settings.tsx parity):
 * Bots registry and Lark provisioning compose the same ListSection/ListRow
 * as the other settings. State is local; credentials and authorization are
 * explicit prototype previews.
 */
import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, Check, CheckCircle2, Clock3, Loader2, Plus, RefreshCw,
  ScanLine, ShieldCheck, Upload,
} from 'lucide-react';
import {
  AgentAvatar, Button, CopyButton, Dialog, Field, FilePickButton, Flex, IconButton,
  ListRow, QrCode, Segmented, Select, Switch, Tag, Text, TextField,
} from '@peers-touch/ui';
import { makeTranslate, usePrefs, type StringKey, type Translate } from '../../prefs';
import { SettingsRow, SettingsSection } from '../SettingsPrimitives';
import '../settings.css';

function useT(): { t: Translate } {
  const prefs = usePrefs();
  return { t: makeTranslate(prefs.locale) };
}

/* ── Bots (BotChannels parity: registry + one-time credential issuance) ─ */

type BotState = 'active' | 'disabled' | 'revoked';
interface RegistryBot {
  id: string;
  name: string;
  publishingId: string;
  state: BotState;
  rateLimitPerMinute: number;
  avatarName: string | null;
}
interface CredentialReveal {
  titleKey: StringKey;
  secret: string;
  ingressUrl?: string;
}

const BOT_STORAGE_KEY = 'peers.prototype.northstar.registry-bots.v1';

const INITIAL_BOTS: RegistryBot[] = [
  { id: 'bot-build', name: 'Build Bot', publishingId: 'program/build', state: 'active', rateLimitPerMinute: 60, avatarName: null },
  { id: 'bot-release', name: 'Release Bot', publishingId: 'program/release', state: 'disabled', rateLimitPerMinute: 30, avatarName: null },
];

function loadBots(): RegistryBot[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(BOT_STORAGE_KEY) ?? 'null');
    if (!Array.isArray(parsed)) return INITIAL_BOTS;
    return parsed.filter((item): item is RegistryBot => (
      item && typeof item === 'object'
      && typeof item.id === 'string'
      && typeof item.name === 'string'
      && typeof item.publishingId === 'string'
      && ['active', 'disabled', 'revoked'].includes(item.state)
      && typeof item.rateLimitPerMinute === 'number'
    ));
  } catch {
    return INITIAL_BOTS;
  }
}

let botFixtureSequence = 0;
const nextBotFixtureId = () => `${Date.now().toString(36)}-${++botFixtureSequence}`;
function createSecret(): string {
  // Preview credentials never authorize a real Station. Keep fixture creation
  // available on the explicitly supported remote HTTP preview origin.
  return `ptb_preview_${nextBotFixtureId()}`;
}

function createPublishingId(name: string, bots: RegistryBot[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'bot';
  let candidate = `program/${base}`;
  let suffix = 2;
  while (bots.some(bot => bot.publishingId === candidate)) {
    candidate = `program/${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

const botInitials = (name: string) => name.slice(0, 2).toUpperCase();

export function BotsSection() {
  const { t } = useT();
  const [bots, setBots] = useState<RegistryBot[]>(loadBots);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [avatarName, setAvatarName] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<CredentialReveal | null>(null);
  const [secretRevealed, setSecretRevealed] = useState(false);
  const [rotating, setRotating] = useState<RegistryBot | null>(null);
  const [revoking, setRevoking] = useState<RegistryBot | null>(null);
  const [copyError, setCopyError] = useState(false);

  useEffect(() => {
    localStorage.setItem(BOT_STORAGE_KEY, JSON.stringify(bots));
  }, [bots]);

  useEffect(() => {
    setSecretRevealed(false);
    setCopyError(false);
  }, [credentials]);

  const patch = (id: string, p: Partial<RegistryBot>) =>
    setBots(list => list.map(bot => bot.id === id ? { ...bot, ...p } : bot));

  const stateKey = (s: BotState): StringKey =>
    s === 'active' ? 'bots.state.active' : s === 'disabled' ? 'bots.state.disabled' : 'bots.state.revoked';

  const createBot = () => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    const publishingId = createPublishingId(trimmedName, bots);
    setBots(list => [...list, {
      id: `bot-${nextBotFixtureId()}`,
      name: trimmedName,
      publishingId,
      state: 'active',
      rateLimitPerMinute: 60,
      avatarName,
    }]);
    setCreateOpen(false);
    setName('');
    setAvatarName(null);
    // Credential issuance is the product point of "create": the ingress path
    // and the one-time secret must surface before the modal closes, never later.
    setCredentials({ titleKey: 'bots.credTitle', ingressUrl: `/v1/message-publishing/${publishingId}`, secret: createSecret() });
  };

  const rotateSecret = () => {
    if (!rotating) return;
    setRotating(null);
    setCredentials({ titleKey: 'bots.newSecretTitle', secret: createSecret() });
  };

  const curlSnippet = useMemo(() => {
    if (!credentials?.ingressUrl) return '';
    return `curl -X POST "$STATION_ORIGIN${credentials.ingressUrl}" \\
  -H "Authorization: Bearer ${credentials.secret}" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: <unique-id>" \\
  --data '{"content":{"text":{"text":"Build passed"}},"source_context":{"program":"ci"}}'`;
  }, [credentials]);

  return (
    <SettingsSection title={t('bots.title')} showHeading={false}
      extra={<Button actionId="bot.create-open" emphasis="secondary" density="compact" leading={<Plus size={13} />}
        label={t('bots.add')} onActivate={() => setCreateOpen(true)} />}>
      {bots.map(bot => (
        <ListRow className="sk-bot-row" key={bot.id} data-bot={bot.id} data-bot-state={bot.state}
          label={<Flex direction="row" align="center" gap={8} className="sk-bot-title">
            {bot.avatarName && <AgentAvatar name={bot.name} size={28}>{botInitials(bot.name)}</AgentAvatar>}
            <Text strong truncate title={bot.name}>{bot.name}</Text>
            <Tag tone={bot.state === 'active' ? 'success' : 'neutral'}>{t(stateKey(bot.state))}</Tag>
          </Flex>}
          description={<Flex direction="row" align="center" gap={8} className="sk-bot-meta">
            <Text as="code" tone="muted" truncate title={bot.publishingId}>{bot.publishingId}</Text>
            <span>{bot.rateLimitPerMinute} {t('bots.perMinute')}</span>
          </Flex>}
          control={bot.state === 'revoked' ? undefined : (
            <Flex direction="row" align="center" gap={8} className="sk-bot-actions">
              <Switch checked={bot.state === 'active'} aria-label={bot.name}
                onCheckedChange={checked => patch(bot.id, { state: checked ? 'active' : 'disabled' })} />
              <IconButton actionId={`bot.${bot.id}.rotate`} iconId="key-round" iconSize={14}
                emphasis="quiet" density="compact" label={t('bots.rotate')}
                onActivate={() => setRotating(bot)} />
              <IconButton actionId={`bot.${bot.id}.revoke`} iconId="delete" iconSize={14}
                emphasis="quiet" density="compact" tone="danger" label={t('bots.revoke')}
                onActivate={() => setRevoking(bot)} />
            </Flex>
          )} />
      ))}
      {bots.length === 0 && <SettingsRow label={t('bots.empty')} />}

      {/* Create: name + optional avatar only; rate limit is a registry
          property fixed at creation, never a native number spinner here. */}
      <Dialog open={createOpen} onDismiss={() => setCreateOpen(false)} title={t('bots.add')}
        width={460} closeLabel={t('common.cancel')}
        footer={
          <>
            <Button actionId="bot.create-cancel" emphasis="quiet" label={t('common.cancel')}
              onActivate={() => { setCreateOpen(false); setName(''); setAvatarName(null); }} />
            <Button actionId="bot.create-confirm" emphasis="primary" leading={<Check size={14} />}
              label={t('bots.createConfirm')}
              availability={!name.trim() ? { kind: 'disabled', reason: t('bots.field.name') } : undefined}
              onActivate={createBot} />
          </>
        }>
        <div className="sk-resource-form">
          <Field label={t('bots.field.name')} required>
            <TextField autoFocus aria-label={t('bots.field.name')} placeholder={t('bots.namePlaceholder')}
              value={name} data-bot-name onValueChange={setName}
              onEnter={event => { event.preventDefault(); createBot(); }} />
          </Field>
          <Field label={t('bots.field.avatar')}>
            <FilePickButton actionId="bot.avatar-pick" accept="image/*"
              emphasis="quiet" density="compact" leading={<Upload size={13} />}
              label={avatarName ?? t('bots.field.avatar')}
              onFiles={files => setAvatarName(files[0]?.name ?? null)} />
          </Field>
        </div>
      </Dialog>

      {/* One-time credentials: shown immediately on create/rotate, never
          retrievable again after dismissal. */}
      <Dialog open={!!credentials} onDismiss={() => setCredentials(null)} title={credentials ? t(credentials.titleKey) : ''}
        width={560} closeLabel={t('common.cancel')}
        footer={
          <Button actionId="bot.cred-done" emphasis="primary" label={t('bots.credDone')}
            onActivate={() => setCredentials(null)} />
        }>
        <div className="sk-bot-cred" data-bot-credential>
          <p className="sk-field-hint">{t('bots.previewOnly')}</p>
          <p className="sk-field-hint" data-bot-cred-once>{t('bots.credOnce')}</p>
          {credentials?.ingressUrl ? (
            <Field label={t('bots.credIngress')}>
              <TextField readOnly aria-label={t('bots.credIngress')} value={credentials.ingressUrl} data-bot-cred-ingress
                trailing={<CopyButton actionId="bot.cred-copy-ingress" text={credentials.ingressUrl}
                  emphasis="quiet" density="compact" label="" copiedLabel="" aria-label={t('bots.credCopyIngress')}
                  title={t('bots.credCopyIngress')} onCopyError={() => setCopyError(true)} />} />
            </Field>
          ) : null}
          <Field label={t('bots.credSecret')}>
            <TextField readOnly aria-label={t('bots.credSecret')} type={secretRevealed ? 'text' : 'password'} value={credentials?.secret ?? ''}
              data-bot-cred-secret
              trailing={<span className="sk-bot-cred-actions">
                <IconButton actionId="bot.cred-reveal" iconId={secretRevealed ? 'eye-off' : 'eye'} iconSize={14}
                  emphasis="quiet" density="compact" label={t('bots.credSecret')}
                  onActivate={() => setSecretRevealed(v => !v)} />
                <CopyButton actionId="bot.cred-copy-secret" text={credentials?.secret ?? ''}
                  emphasis="quiet" density="compact" label="" copiedLabel="" aria-label={t('bots.credCopySecret')}
                  title={t('bots.credCopySecret')} onCopyError={() => setCopyError(true)} />
              </span>} />
          </Field>
          {copyError && <p role="alert" className="sk-error-text">{t('account.copyFailed')}</p>}
          {curlSnippet ? (
            <div className="sk-bot-curl">
              <span>{t('bots.credCurl')}</span>
              <pre data-bot-cred-curl>{curlSnippet}</pre>
            </div>
          ) : null}
        </div>
      </Dialog>

      <Dialog open={!!rotating} onDismiss={() => setRotating(null)} title={t('bots.rotateTitle')}
        width={460} closeLabel={t('common.cancel')}
        footer={
          <>
            <Button actionId="bot.rotate-cancel" emphasis="quiet" label={t('common.cancel')}
              onActivate={() => setRotating(null)} />
            <Button actionId="bot.rotate-confirm" emphasis="primary" tone="danger"
              label={t('bots.rotateConfirm')} onActivate={rotateSecret} />
          </>
        }>
        <p className="sk-field-hint">{rotating ? t('bots.rotateBody', { name: rotating.name }) : ''}</p>
      </Dialog>

      <Dialog open={!!revoking} onDismiss={() => setRevoking(null)} title={t('bots.revokeTitle')}
        width={460} closeLabel={t('common.cancel')}
        footer={
          <>
            <Button actionId="bot.revoke-cancel" emphasis="quiet" label={t('common.cancel')}
              onActivate={() => setRevoking(null)} />
            <Button actionId="bot.revoke-confirm" emphasis="primary" tone="danger"
              label={t('bots.revoke')}
              onActivate={() => {
                if (revoking) patch(revoking.id, { state: 'revoked' });
                setRevoking(null);
              }} />
          </>
        }>
        <p className="sk-field-hint">{revoking ? t('bots.revokeBody', { name: revoking.name }) : ''}</p>
      </Dialog>
    </SettingsSection>
  );
}

/* ── Lark (real provisioning flow: managed QR scan / existing app) ───── */

interface Channel { id: string; name: string; domain: string; connected: boolean; delivery: boolean; inbound: boolean }
const INITIAL_CHANNELS: Channel[] = [
  { id: 'ch-lark-1', name: '飞书 · 松绿物业', domain: 'songlutf.feishu.cn', connected: true, delivery: true, inbound: false },
];

type WizMode = 'managed' | 'existing';
type WizStep = 'form' | 'qr';
type QrPhase = 'waiting' | 'scanned' | 'done';

export function LarkSection() {
  const { t } = useT();
  const [channels, setChannels] = useState<Channel[]>(INITIAL_CHANNELS);
  const [wizard, setWizard] = useState(false);
  const [mode, setMode] = useState<WizMode>('managed');
  const [step, setStep] = useState<WizStep>('form');
  const [appName, setAppName] = useState('');
  const [platform, setPlatform] = useState<'feishu' | 'lark'>('feishu');
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [qrPhase, setQrPhase] = useState<QrPhase>('waiting');
  const [removing, setRemoving] = useState<string | null>(null);

  const patch = (id: string, p: Partial<Channel>) =>
    setChannels(list => list.map(channel => channel.id === id ? { ...channel, ...p } : channel));

  const finishManaged = (name: string, domainHost: string) => {
    setChannels(list => [...list, {
      id: `local-${Date.now()}`,
      name: t('channels.nameNew', { tenant: name || t('channels.tenantFallback') }),
      domain: domainHost, connected: true, delivery: true, inbound: false,
    }]);
    setWizard(false);
  };

  const openWizard = () => {
    setWizard(true);
  };
  const cancelWizard = () => {
    setWizard(false); setStep('form'); setMode('managed'); setAppName('');
    setAppId(''); setAppSecret(''); setQrPhase('waiting');
  };

  const existingReady = appId.trim().length > 0 && appSecret.trim().length > 0;
  const checkExisting = () => {
    if (!existingReady) return;
    const host = platform === 'feishu' ? 'feishu.cn' : 'larksuite.com';
    finishManaged(appId.trim(), host);
    setAppId(''); setAppSecret('');
  };

  const platformOptions = [
    { value: 'feishu', label: t('channels.platform.feishu') },
    { value: 'lark', label: t('channels.platform.lark') },
  ] as const;

  return (
    <SettingsSection title={t('channels.title')} showHeading={false}
      extra={
        <Button actionId="channel.add-open" emphasis="secondary" density="compact"
          leading={<Plus size={13} />} label={t('channels.add')} onActivate={openWizard} />
      }>
      {channels.map(channel => (
        <Fragment key={channel.id}>
          <ListRow data-channel-id={channel.id}
            label={<Flex direction="row" align="center" gap={8} className="sk-channel-title">
              <Text strong truncate title={channel.name}>{channel.name}</Text>
              <Tag tone={channel.connected ? 'success' : 'neutral'}>
                {channel.connected ? t('channels.connected') : t('channels.disconnected')}
              </Tag>
            </Flex>}
            description={<Text tone="muted" truncate title={channel.domain}>{channel.domain}</Text>}
            control={<IconButton actionId={`channel.remove-${channel.id}`} iconId="delete" iconSize={14}
              emphasis="quiet" density="compact" tone="danger" label={t('common.remove')}
              onActivate={() => setRemoving(channel.id)} />} />
          <ListRow label={t('channels.delivery')} data-channel-setting={`${channel.id}.delivery`}
            control={<Switch checked={channel.delivery} aria-label={t('channels.deliveryAria')}
              onCheckedChange={checked => patch(channel.id, { delivery: checked })} />} />
          <ListRow label={t('channels.inbound')} data-channel-setting={`${channel.id}.inbound`}
            control={<Switch checked={channel.inbound} aria-label={t('channels.inboundAria')}
              onCheckedChange={checked => patch(channel.id, { inbound: checked })} />} />
        </Fragment>
      ))}
      <SettingsRow label={t('channels.botsTitle')} description={t('channels.botsDesc')} />

      <Dialog open={wizard} onDismiss={() => setWizard(false)} title={t('channels.dialogTitle')}
        width={560} style={{ height: 560 }} contentStyle={{ flex: 1 }} closeLabel={t('common.close')}
        footer={<>
          <Button actionId="channel.cancel" emphasis="quiet" label={t('common.cancel')} onActivate={cancelWizard} />
          {step === 'qr'
          ? <>
              <Button actionId="channel.qr-back" emphasis="quiet" leading={<ArrowLeft size={14} />}
                label={t('channels.back')} onActivate={() => setStep('form')} />
              <Button actionId="channel.qr-simulate" emphasis="primary"
                label={t(qrPhase === 'waiting' ? 'account.simulateScan'
                  : qrPhase === 'scanned' ? 'channels.previewConfirm' : 'channels.previewFinish')}
                onActivate={() => {
                  if (qrPhase === 'waiting') setQrPhase('scanned');
                  else if (qrPhase === 'scanned') setQrPhase('done');
                  else {
                    finishManaged(appName.trim(), platform === 'feishu' ? 'feishu.cn' : 'larksuite.com');
                    setStep('form'); setAppName(''); setQrPhase('waiting');
                  }
                }} />
            </>
          : mode === 'managed'
            ? <Button actionId="channel.authorize" emphasis="primary" leading={<ScanLine size={14} />}
                label={t('channels.next')}
                availability={!appName.trim() ? { kind: 'disabled', reason: t('channels.appName') } : undefined}
                onActivate={() => setStep('qr')} />
            : <Button actionId="channel.check-app" emphasis="primary"
                leading={<Check size={14} />}
                label={t('channels.previewFinish')}
                availability={!existingReady
                  ? { kind: 'disabled', reason: t('channels.credentialsRequired') } : undefined}
                onActivate={checkExisting} />}
        </>}>
        <div className="sk-wizard" data-wizard-step={step} data-wiz-mode={mode}>
          <p className="sk-field-hint">{t('channels.previewOnly')}</p>
          {step === 'form' && (
            <>
              {/* Provisioning method: managed app via Lark scan, or bind an
                  existing app by credentials — a Segmented, never hand-rolled tabs. */}
              <div className="sk-wiz-tabs">
                <Segmented<WizMode> label="接入方式" density="compact" value={mode}
                  options={(['managed', 'existing'] as WizMode[]).map(m => ({
                    value: m,
                    label: t(m === 'managed' ? 'channels.method.managed' : 'channels.method.existing'),
                  }))}
                  onValueChange={value => setMode(value ?? 'managed')} />
              </div>

              {mode === 'managed' ? (
                <div className="sk-wiz-form">
                  <div className="sk-resource-form">
                    <Field label={t('channels.appName')} required>
                      <TextField aria-label={t('channels.appName')}
                        placeholder={t('channels.appNamePlaceholder')}
                        value={appName} data-channel-app-name
                        onValueChange={setAppName} />
                    </Field>
                    <Field label={t('channels.platform')}>
                      <Select label={t('channels.platform')} value={platform} options={platformOptions}
                        onValueChange={value => setPlatform((value as 'feishu' | 'lark') ?? 'feishu')} />
                    </Field>
                  </div>
                  <div className="sk-wiz-scancard">
                    <span className="sk-wiz-scancard-icon"><ScanLine size={17} /></span>
                    <span className="sk-wiz-scancard-text">
                      <strong>{t('channels.scanCard.title')}</strong>
                      <span>{t('channels.scanCard.body')}</span>
                    </span>
                  </div>
                  <ul className="sk-wiz-points">
                    <li><Check size={13} /> {t('channels.managed.point1')}</li>
                    <li><Check size={13} /> {t('channels.managed.point2')}</li>
                  </ul>
                </div>
              ) : (
                <div className="sk-wiz-form">
                  <div className="sk-resource-form">
                    <Field label={t('channels.platform')}>
                      <Select label={t('channels.platform')} value={platform} options={platformOptions}
                        onValueChange={value => setPlatform((value as 'feishu' | 'lark') ?? 'feishu')} />
                    </Field>
                    <Field label={t('channels.appId')} required>
                      <TextField aria-label={t('channels.appId')} placeholder={t('channels.appIdPlaceholder')}
                        value={appId} data-channel-app-id onValueChange={setAppId} />
                    </Field>
                    <Field label={t('channels.appSecret')} required>
                      <TextField aria-label={t('channels.appSecret')} placeholder={t('channels.appSecretPlaceholder')}
                        type="password" value={appSecret} data-channel-app-secret onValueChange={setAppSecret} />
                    </Field>
                  </div>
                  <p className="sk-wiz-note"><ShieldCheck size={13} /> {t('channels.existing.note')}</p>
                </div>
              )}
            </>
          )}

          {step === 'qr' && (
            <div className="sk-wiz-qr" data-qr-phase={qrPhase}>
              {/* Left: the code is the hero — everything explanatory moves right. */}
              <div className="sk-wiz-qr-main">
                <div className="sk-wiz-qr-frame">
                  <QrCode value={`peers-touch://prototype/lark/${encodeURIComponent(appName)}`} size={180} label={t('channels.previewOnly')} />
                </div>
                <span className="sk-wiz-qr-scan"><ScanLine size={14} /> {t('channels.qr.scanHint')}</span>
                <Button actionId="channel.qr.refresh" emphasis="quiet" density="compact"
                  className="sk-wiz-qr-refresh"
                  leading={<RefreshCw size={12} />} label={t('channels.qr.refresh')}
                  onActivate={() => setQrPhase('waiting')} />
              </div>
              <div className="sk-wiz-qr-side">
                <span className="sk-wiz-qr-eyebrow">{t('channels.qr.eyebrow')}</span>
                <h3>{t('channels.qr.title')}</h3>
                <div className="sk-wiz-qr-status">
                  {qrPhase === 'waiting' && <Clock3 size={15} />}
                  {qrPhase === 'scanned' && <Loader2 size={15} className="sk-spin" />}
                  {qrPhase === 'done' && <CheckCircle2 size={15} />}
                  <span>{t(`channels.qr.status.${qrPhase}` as StringKey)}</span>
                </div>
                <ol className="sk-wiz-steps">
                  {[
                    { key: 'step1', phase: 'waiting' as QrPhase },
                    { key: 'step2', phase: 'scanned' as QrPhase },
                    { key: 'step3', phase: 'done' as QrPhase },
                  ].map((s, i) => {
                    const order = ['waiting', 'scanned', 'done'] as const;
                    const phaseIndex = order.indexOf(qrPhase);
                    const reached = phaseIndex > i;
                    const active = phaseIndex === i;
                    return (
                      <li key={s.key} data-reached={reached ? 'true' : 'false'} data-active={active ? 'true' : 'false'}>
                        <span className="sk-wiz-steps-index">{reached ? <Check size={12} /> : i + 1}</span>
                        <span>{t(`channels.qr.${s.key}` as StringKey)}</span>
                      </li>
                    );
                  })}
                </ol>
                <div className="sk-wiz-qr-meta">
                  <span>{t('channels.qr.managedName')}：{appName.trim() || '—'}</span>
                  <span>{t('channels.qr.expire')}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </Dialog>

      <Dialog open={!!removing} onDismiss={() => setRemoving(null)} title={t('channels.removeDialogTitle')}
        width={420} closeLabel={t('common.cancel')}
        footer={
          <>
            <Button actionId="channel.remove-cancel" emphasis="quiet" label={t('common.cancel')}
              onActivate={() => setRemoving(null)} />
            <Button actionId="channel.remove-confirm" emphasis="primary" tone="danger"
              label={t('channels.removeConfirm')}
              onActivate={() => {
                setChannels(list => list.filter(channel => channel.id !== removing));
                setRemoving(null);
              }} />
          </>
        }>
        <p className="sk-field-hint">{t('channels.removeBody')}</p>
      </Dialog>
    </SettingsSection>
  );
}
