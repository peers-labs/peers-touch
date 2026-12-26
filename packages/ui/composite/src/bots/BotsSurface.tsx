import { useEffect, useState } from 'react';
import {
  AgentAvatar, AvatarEdit, Button, ConfirmAction, CopyButton, Dialog, Empty, Field, Flex,
  Icon, IconButton, ListRow, ListSection, LoadingLine, Menu, Select, Switch, Tag, Text, TextField,
} from '@peers-touch/ui';
import { botsCopy } from './bots.copy';
import type { BotsSurfaceProps } from './bots.types';
import './bots.css';

export function BotsSurface({ model: m, intents, locale, renderAvatar, renderAvatarPicker, draftAvatar, avatarPicker }: BotsSurfaceProps) {
  const c = botsCopy(locale);
  const [revealFor, setRevealFor] = useState<BotsSurfaceProps['model']['credential']>(null);
  const revealed = !!m.credential && revealFor === m.credential;
  const [revoking, setRevoking] = useState<{ botPtid: string; scope: BotsSurfaceProps['model']['scopeKey'] } | null>(null);
  const revokeTarget = revoking?.scope === m.scopeKey && m.bots.some(bot => bot.botPtid === revoking?.botPtid && bot.state !== 4)
    ? revoking : null;
  useEffect(() => { setRevealFor(null); }, [m.credential]);
  const act = intents.onAction;
  const credential = m.credential;
  const curl = credential?.ingressUrl
    ? `curl -X POST "$STATION_ORIGIN${credential.ingressUrl}" \\\n  -H "Authorization: Bearer $BOT_SECRET" \\\n  -H "Content-Type: application/json" \\\n  -H "Idempotency-Key: <unique-id>" \\\n  --data '{"content":{"text":{"text":"Build passed"}},"source_context":{"program":"ci"}}'`
    : '';
  const disabled = { kind: 'disabled' as const, reason: c.busy };
  const closeCreate = () => { if (!m.creating) act('create-close'); };

  return (
    <div className="ptc-bots" data-ui-surface="bots">
      <ListSection inset aria-label={c.title}
        actions={<Button actionId="bots-create-open" emphasis="secondary" density="compact"
          leading={<Icon iconId="plus" size={14} />} label={c.create}
          availability={m.loading && !m.bots.length ? { kind: 'disabled', reason: c.loading }
            : m.creating || m.bindingSaving || m.busyPtid ? disabled : undefined}
          onActivate={() => act('create-open')} />}>
        <div className="ptc-bots-content" aria-busy={m.loading}>
          {m.loading && m.bots.length === 0 ? (
            <div data-bots-state="loading"><LoadingLine label={c.loading} /></div>
          ) : m.error && m.bots.length === 0 ? (
            <Empty data-bots-state="error" description={<Flex direction="column" gap={8}>
              <Text strong>{c.loadFailed}</Text><Text tone="secondary" role="alert">{m.error}</Text>
            </Flex>} action={<Button actionId="bots-load-retry" emphasis="secondary" density="compact"
              label={c.retry} onActivate={() => act('retry')} />} />
          ) : m.bots.length === 0 ? (
            <Empty data-bots-state="empty" description={<Flex direction="column" gap={8}>
              <Text strong>{c.empty}</Text><Text tone="secondary">{c.emptyDescription}</Text>
            </Flex>} />
          ) : (
            <>
              {m.error && <div className="ptc-bots-error" role="alert">
                <Icon iconId="warning" size={16} /><Text>{m.error}</Text>
                <Button actionId="bots-load-retry" emphasis="quiet" density="compact"
                  label={c.retry} onActivate={() => act('retry')} />
              </div>}
              {m.bots.map(bot => {
                const revoked = bot.state === 4;
                const busy = !!m.busyPtid || m.bindingSaving || m.creating;
                const binding = bot.agentBinding;
                const agent = binding && m.agents.find(a => a.id === binding.agentId);
                return <ListRow key={bot.botPtid} className="ptc-bots-row" wrap="never" iconAlign="start"

                  data-bot={bot.botPtid} data-bot-state={bot.state}
                  icon={<AvatarEdit className="ptc-bots-avatar" label={c.avatar} placement="corner"
                    action={!revoked && (renderAvatarPicker?.(bot) ?? <IconButton actionId={`bot-avatar-${bot.botPtid}`} iconId="pencil-line"
                      iconSize={12} density="compact" emphasis="secondary" label={c.avatar}
                      availability={busy ? disabled : undefined} onActivate={() => act('avatar', bot.botPtid)} />)}>
                    {renderAvatar?.(bot) ?? <AgentAvatar name={bot.name} size={36} />}
                  </AvatarEdit>}
                  label={<Flex direction="row" align="center" gap={8} className="ptc-bots-title">
                    <Text strong truncate title={bot.name}>{bot.name}</Text>
                    <Tag tone={bot.state === 2 ? 'success' : revoked ? 'danger' : 'neutral'}>
                      {bot.state === 2 ? c.active : bot.state === 3 ? c.disabled : revoked ? c.revoked : String(bot.state)}
                    </Tag>
                  </Flex>}
                  description={<span className="ptc-bots-description">
                    <span className="ptc-bots-meta">
                      <Text as="code" tone="muted" truncate title={bot.publishingId}>{bot.publishingId}</Text>
                      <Text tone="muted">{bot.rateLimitPerMinute} {c.perMinute}</Text>
                    </span>
                    <Text tone="secondary" truncate title={binding ? agent?.title || agent?.name || binding.agentId : c.receiveOnly}>
                      {binding ? `${agent?.title || agent?.name || binding.agentId} · ${binding.enabled ? c.autoReply : c.paused}` : c.receiveOnly}
                    </Text>
                  </span>}
                  control={<span className="ptc-bots-actions">
                    {!revoked && <>
                      <Switch checked={bot.state === 2} disabled={busy}
                        aria-label={`${bot.state === 2 ? c.disable : c.enable} ${bot.name}`}
                        onCheckedChange={checked => act(checked ? 'enable' : 'disable', bot.botPtid)} />
                      <Menu label={c.more} actions={[
                        { id: `bot-bind-${bot.botPtid}`, label: c.bind, iconId: 'link-2',
                          onActivate: () => act('bind-open', bot.botPtid) },
                        { id: `bot-rotate-open-${bot.botPtid}`, label: c.rotate, iconId: 'key-round',
                          onActivate: () => act('rotate-open', bot.botPtid) },
                        { id: `bot-revoke-trigger-${bot.botPtid}`, label: c.revoke, iconId: 'delete', tone: 'danger',
                          onActivate: () => setRevoking({ botPtid: bot.botPtid, scope: m.scopeKey }) },
                      ]}>
                        <IconButton actionId={`bot-manage-${bot.botPtid}`} iconId="more-horizontal" iconSize={14}
                          density="compact" emphasis="quiet" label={c.more} availability={busy ? disabled : undefined} />
                      </Menu>
                    </>}
                  </span>} />;
              })}
            </>
          )}
        </div>
      </ListSection>

      <Dialog open={m.createOpen} onDismiss={closeCreate} title={c.create} width={480} closeLabel={c.cancel}
        footer={<>
          <Button actionId="bots-create-cancel" emphasis="quiet" label={c.cancel}
            availability={m.creating ? disabled : undefined} onActivate={closeCreate} />
          <Button actionId="bots-create-submit" emphasis="primary" label={c.generate}
            execution={m.creating ? 'pending' : 'idle'}
            availability={!m.name.trim() ? { kind: 'disabled', reason: c.name } : undefined}
            onActivate={() => act('create-submit')} />
        </>}>
        <div className="ptc-bots-form">
          <AvatarEdit className="ptc-bots-draft-avatar" label={c.optionalAvatar} title={m.avatarName || c.optionalAvatar}
            action={avatarPicker ?? <IconButton actionId="bots-pick-avatar" iconId="pencil-line" iconSize={14} density="compact"
              emphasis="secondary" label={c.optionalAvatar} availability={m.creating ? disabled : undefined}
              onActivate={() => act('pick-avatar')} />}>
            {draftAvatar ?? <AgentAvatar name={m.name || c.title} size={64} />}
          </AvatarEdit>
          <Field label={c.name} required>
            <TextField autoFocus data-bot-name aria-label={c.name} placeholder={c.namePlaceholder} value={m.name}
              onValueChange={intents.onName} onEnter={() => act('create-submit')} />
          </Field>
        </div>
      </Dialog>

      <Dialog open={!!credential} onDismiss={() => act('credential-close')}
        title={credential?.rotated ? c.newSecret : c.credentials} width={560} closeLabel={c.cancel}
        footer={<Button actionId="bot-credential-done" emphasis="primary" label={c.done}
          onActivate={() => act('credential-close')} />}>
        {credential && <div className="ptc-bots-credential" data-bot-credential>
          <Text tone="secondary">{c.once}</Text>
          {credential.ingressUrl && <Field label={c.ingress}>
            <TextField readOnly data-bot-cred-ingress aria-label={c.ingress} value={credential.ingressUrl}
              trailing={<CopyButton actionId="bot-copy-ingress" text={credential.ingressUrl} label={c.copy}
                copiedLabel={c.copied} emphasis="quiet" density="compact" />} />
          </Field>}
          <Field label={c.secret}>
            <TextField readOnly data-bot-cred-secret aria-label={c.secret} type={revealed ? 'text' : 'password'} value={credential.secret}
              trailing={<Flex direction="row">
                <IconButton actionId="bot-secret-reveal" iconId={revealed ? 'eye-off' : 'eye'} iconSize={14}
                  density="compact" emphasis="quiet" label={revealed ? c.hide : c.show}
                  onActivate={() => setRevealFor(revealed ? null : m.credential)} />
                <CopyButton actionId="bot-copy-secret" text={credential.secret} label={c.copy}
                  copiedLabel={c.copied} emphasis="quiet" density="compact" />
              </Flex>} />
          </Field>
          {curl && <Field label={c.curl}><pre className="ptc-bots-curl" data-bot-cred-curl>{curl}</pre></Field>}
        </div>}
      </Dialog>

      <Dialog open={!!m.rotatingBot} onDismiss={() => { if (!m.busyPtid) act('rotate-close'); }}
        title={c.rotate} width={480} closeLabel={c.cancel}
        footer={<>
          <Button actionId="bots-rotate-cancel" emphasis="quiet" label={c.cancel}
            availability={m.busyPtid ? disabled : undefined} onActivate={() => act('rotate-close')} />
          <Button actionId="bots-rotate-confirm" emphasis="primary" tone="danger" label={c.rotateNow}
            execution={m.busyPtid === m.rotatingBot?.botPtid ? 'pending' : 'idle'} onActivate={() => act('rotate-submit')} />
        </>}>
        <Text>{c.rotateWarn} {m.rotatingBot?.name}</Text>
      </Dialog>

      <Dialog open={!!m.bindingBot} onDismiss={() => { if (!m.bindingSaving) act('bind-close'); }}
        title={c.bindingTitle} width={480} closeLabel={c.cancel}
        footer={<div className="ptc-bots-binding-footer">
          <span>{m.bindingBot?.agentBinding && <ConfirmAction actionId="bots-unbind-confirm"
            title={c.unbindConfirm} confirmLabel={c.unbind} cancelLabel={c.cancel} onConfirm={() => act('unbind')}>
            <Button actionId="bots-unbind-trigger" tone="danger" emphasis="secondary" label={c.unbind}
              availability={m.bindingSaving ? disabled : undefined} />
          </ConfirmAction>}</span>
          <Flex direction="row" gap={8}>
            <Button actionId="bots-bind-cancel" emphasis="quiet" label={c.cancel}
              availability={m.bindingSaving ? disabled : undefined} onActivate={() => act('bind-close')} />
            <Button actionId="bots-bind-save" emphasis="primary" label={c.save}
              execution={m.bindingSaving ? 'pending' : 'idle'}
              availability={m.agentsLoading || m.agentsError || !m.draftAgentId.trim()
                ? { kind: 'disabled', reason: m.agentsLoading ? c.loadingAgents : m.agentsError || c.selectAgent } : undefined}
              onActivate={() => act('bind-save')} />
          </Flex>
        </div>}>
        <div className="ptc-bots-binding">
          <Text tone="secondary">{c.bindingIntro}</Text>
          {m.bindingError && <Flex direction="column" gap={8}>
            <Text role="alert" tone="danger">{m.bindingError}</Text>
            <Button actionId="bots-binding-reload" emphasis="secondary" density="compact" label={c.reviewBinding}
              execution={m.loading ? 'pending' : 'idle'} onActivate={() => act('binding-reload')} />
          </Flex>}
          <Field label={c.agent}>
            {m.agentsLoading ? <LoadingLine label={c.loadingAgents} /> : m.agentsError ? <Flex direction="column" gap={8}>
              <Text role="alert" tone="danger">{m.agentsError}</Text>
              <Button actionId="bots-agents-retry" emphasis="secondary" density="compact" label={c.retry}
                onActivate={() => act('agents-retry')} />
            </Flex> : <>
            <Select searchable aria-label={c.agent} placeholder={c.selectAgent} value={m.draftAgentId || undefined}
              options={m.agents.map(a => ({ value: a.id, label: a.title || a.name || a.id }))}
              onValueChange={value => { if (typeof value === 'string') intents.onAgentId(value); }} />
            {m.agents.length === 0 && <Text tone="secondary">{c.noAgents}</Text>}
            </>}
          </Field>
          <Field label={c.bindingEnabled} description={c.bindingHint}>
            <Switch checked={m.draftEnabled} aria-label={c.bindingEnabled}
              onCheckedChange={intents.onBindingEnabled} />
          </Field>
        </div>
      </Dialog>
      <Dialog open={!!revokeTarget} onDismiss={() => { if (!m.busyPtid) setRevoking(null); }}
        title={c.revoke} width={480} closeLabel={c.cancel}
        footer={<>
          <Button actionId="bots-revoke-cancel" emphasis="quiet" label={c.cancel}
            availability={m.busyPtid ? disabled : undefined} onActivate={() => setRevoking(null)} />
          <Button actionId="bots-revoke-confirm" emphasis="primary" tone="danger" label={c.revoke}
            execution={m.busyPtid === revokeTarget?.botPtid ? 'pending' : 'idle'} onActivate={() => {
              if (revokeTarget) void Promise.resolve(act('revoke', revokeTarget.botPtid)).then(() =>
                setRevoking(current => current === revokeTarget ? null : current), () => {});
            }} />
        </>}>
        <Text>{c.revokeConfirm} {m.bots.find(bot => bot.botPtid === revokeTarget?.botPtid)?.name}</Text>
      </Dialog>
    </div>
  );
}
