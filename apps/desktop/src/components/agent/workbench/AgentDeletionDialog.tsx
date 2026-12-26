import { useEffect, useState } from 'react';
import { Alert, Button, Dialog, Spin } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import type { AgentDeletionImpact, PreviewAgentDeletionResponse } from '../../../gen/proto/domain/agent/agent_pb';
import { api, type Agent } from '../../../services/desktop_api';

interface Props {
  agent: Agent;
  onClose: () => void;
  onDelete: (id: string, scopeHash: string) => Promise<void>;
}

export function AgentDeletionDialog({ agent, onClose, onDelete }: Props) {
  const { t } = useTranslation('agent');
  const [preview, setPreview] = useState<PreviewAgentDeletionResponse>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [changes, setChanges] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    void api.previewAgentDeletion(agent.id).then(
      (value) => { if (alive) setPreview(value); },
      (reason: unknown) => { if (alive) setError(reason instanceof Error ? reason.message : String(reason)); },
    );
    return () => { alive = false; };
  }, [agent.id]);

  const describe = (item: AgentDeletionImpact) => [
    t(`agent.chat.deleteImpact.kind.${item.kind}`),
    item.name || item.id,
    item.kind === 'version' ? `v${item.revision}` : '',
  ].filter(Boolean).join(' · ');

  const refresh = async () => {
    setBusy(true);
    try {
      const next = await api.previewAgentDeletion(agent.id);
      if (preview && preview.scopeHash !== next.scopeHash) {
        const previous = [...preview.blockers, ...preview.removed, ...preview.retained];
        const current = [...next.blockers, ...next.removed, ...next.retained];
        const key = (item: AgentDeletionImpact) => `${item.kind}:${item.id}:${item.revision}:${item.detail}:${item.name}`;
        const oldKeys = new Set(previous.map(key));
        const newKeys = new Set(current.map(key));
        setChanges([
          ...current.filter((item) => !oldKeys.has(key(item))).map((item) => `${t('agent.chat.deleteImpact.added')} ${describe(item)}`),
          ...previous.filter((item) => !newKeys.has(key(item))).map((item) => `${t('agent.chat.deleteImpact.removed')} ${describe(item)}`),
        ]);
      }
      setPreview(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!preview || preview.blockers.length || busy) return;
    setBusy(true);
    try {
      await onDelete(agent.id, preview.scopeHash);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      // Keep the dialog open. Read original reset progress and changed scope;
      // the next click confirms this new projection, never the stale hash.
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const list = (items: AgentDeletionImpact[]) => (
    <ul>{items.map((item) => (
      <li key={`${item.kind}:${item.id}`} data-pt-agent-delete-impact-kind={item.kind} data-pt-agent-delete-impact-id={item.id}>
        {describe(item)}
      </li>
    ))}</ul>
  );

  const blocked = !preview || preview.blockers.length > 0;

  return (
    <Dialog
      open
      width={640}
      title={t('agent.chat.deleteConfirm.title')}
      onDismiss={() => { if (!busy) onClose(); }}
      footer={
        <>
          <Button
            actionId="agent.delete.cancel"
            emphasis="secondary"
            onActivate={() => { if (!busy) onClose(); }}
          >
            {t('common.action.cancel', { ns: 'common' })}
          </Button>
          <Button
            actionId={`agent.delete.confirm.${agent.id}`}
            emphasis="primary"
            tone="danger"
            execution={busy ? 'pending' : 'idle'}
            availability={blocked
              ? {
                  kind: 'disabled',
                  reason: preview?.blockers.length
                    ? t('agent.chat.deleteImpact.resolve')
                    : t('agent.chat.deleteImpact.refresh'),
                }
              : undefined}
            data-pt-agent-delete-confirm={agent.id}
            onActivate={() => void confirm()}
          >
            {t('agent.chat.menu.delete')}
          </Button>
        </>
      }
    >
      <div data-pt-agent-delete-impact={agent.id} style={{ maxHeight: '60vh', overflowY: 'auto' }}>
        <p>{t('agent.chat.deleteConfirm.content', { name: agent.title || agent.name })}</p>
        {error && <Alert tone="danger" title={<span data-pt-agent-delete-error>{error}</span>} />}
        {changes.length > 0 && (
          <Alert
            tone="warning"
            title={t('agent.chat.deleteImpact.changed')}
            description={<ul>{changes.map((change) => <li key={change}>{change}</li>)}</ul>}
          />
        )}
        {!preview ? <Spin /> : (
          <>
            {preview.blockers.length > 0 && (
              <section data-pt-agent-delete-blockers>
                <h4>{t('agent.chat.deleteImpact.blockers')}</h4>
                <p>{t('agent.chat.deleteImpact.resolve')}</p>
                {list(preview.blockers)}
              </section>
            )}
            <section><h4>{t('agent.chat.deleteImpact.delete')}</h4>{list(preview.removed)}</section>
            <section><h4>{t('agent.chat.deleteImpact.keep')}</h4>{list(preview.retained)}</section>
            {preview.cleanedSessionIds.length > 0 && <p data-pt-agent-delete-cleaned>{t('agent.chat.deleteImpact.cleaned')}: {preview.cleanedSessionIds.join(', ')}</p>}
            {preview.pendingSessionIds.length > 0 && <p data-pt-agent-delete-pending>{t('agent.chat.deleteImpact.pending')}: {preview.pendingSessionIds.join(', ')}</p>}
          </>
        )}
        <Button
          actionId="agent.delete.refresh"
          density="compact"
          execution={busy ? 'pending' : 'idle'}
          onActivate={() => void refresh()}
        >
          {t('agent.chat.deleteImpact.refresh')}
        </Button>
      </div>
    </Dialog>
  );
}
