import { CornerUpRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@peers-touch/ui';
import { useChatStore } from '../../store/chat';
import { useChatTurnDirectionsStore } from '../../store/chatTurnDirections';
import { submitCurrentTurnDirection, withdrawCurrentTurnDirection } from '../../runtimes/chatRuntime';

export function CurrentTurnDirectionControl({ hasLocalAttachments }: { hasLocalAttachments: boolean }) {
  const { t } = useTranslation('chat');
  const record = useChatTurnDirectionsStore((state) => state.targetKey ? state.records[state.targetKey] : undefined);
  const hydrated = useChatTurnDirectionsStore((state) => state.hydrated);
  const text = useChatStore((state) => state.composerDrafts[state.currentSessionKey] ?? '');
  const hasReferences = useChatStore((state) => !!state.composerAttachments[state.currentSessionKey]?.length);
  if (!record || (!record.active && !record.retryText
    && !['running_tool', 'settled'].includes(record.response?.boundaryState ?? ''))) return null;
  const reason = !hydrated ? 'chat.direction.restoring'
    : hasLocalAttachments || hasReferences ? 'chat.direction.textOnly'
    : !text.trim() ? 'chat.direction.inputRequired'
    : new TextEncoder().encode(text).length > 16 * 1024 ? 'chat.direction.tooLong'
    : record.submitting ? 'chat.direction.submitting'
    : record.retryText === text ? undefined
    : record.phase !== 'ready' ? 'chat.direction.boundaryLoading'
    : !['running_tool', 'settled'].includes(record.response?.boundaryState ?? '')
      ? 'chat.direction.boundaryClosed' : undefined;
  return (
    <Button
      actionId="agent-adjust-current-task"
      className="sc-direction-adjust"
      data-pt-agent-turn-direction-submit
      emphasis="quiet"
      density="compact"
      leading={<CornerUpRight size={14} />}
      execution={record.submitting ? 'pending' : 'idle'}
      availability={reason ? { kind: 'disabled', reason: t(reason) } : undefined}
      onActivate={() => { void submitCurrentTurnDirection(); }}
    >
      {t(record.retryText === text ? 'chat.direction.checkOriginal' : 'chat.direction.adjust')}
    </Button>
  );
}

export function TurnDirectionTray() {
  const { t } = useTranslation('chat');
  const conversationId = useChatStore((state) => state.currentSessionKey);
  const records = useChatTurnDirectionsStore((state) => state.records);
  const visible = Object.entries(records).filter(([, record]) => record.conversationId === conversationId
    && (record.response?.directions.length || record.errorKey || record.retryText));
  if (!visible.length) return null;
  return (
    <div aria-label={t('chat.direction.title')}
      style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      {visible.map(([key, record]) => (
        <div key={key} data-pt-agent-turn-directions={record.turnId}>
      {(record.response?.directions ?? []).map((direction) => (
        <div key={direction.directionId}
          data-pt-agent-turn-direction={direction.directionId}
          data-pt-agent-turn-direction-state={direction.status}
          style={{ display: 'flex', alignItems: 'start', flexWrap: 'wrap', gap: 8, minWidth: 0 }}>
          <span style={{ flex: '1 1 180px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {direction.text}
          </span>
          <span role="status">
            {t(direction.status === 'applied' ? 'chat.direction.applied'
              : direction.status === 'cancelled' ? 'chat.direction.withdrawn'
              : record.response?.boundaryState === 'running_tool' ? 'chat.direction.waitingTool'
              : record.response?.boundaryState === 'settled' ? 'chat.direction.waitingDispatch'
              : 'chat.direction.retained')}
          </span>
          {direction.status === 'pending' && (
            <Button actionId={`direction-withdraw-${direction.directionId}`}
              data-pt-agent-turn-direction-withdraw={direction.directionId}
              emphasis="quiet" density="compact"
              execution={record.withdrawingId === direction.directionId ? 'pending' : 'idle'}
              availability={record.withdrawingId ? { kind: 'disabled', reason: t('chat.direction.withdrawing') } : undefined}
              onActivate={() => { void withdrawCurrentTurnDirection(direction.directionId, key); }}>
              {t('chat.direction.withdraw')}
            </Button>
          )}
        </div>
      ))}
      {record.retryText && (
        <div data-pt-agent-turn-direction-unconfirmed={record.turnId}>
          <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{record.retryText}</span>
          <Button actionId={`direction-check-original-${record.turnId}`}
            data-pt-agent-turn-direction-check-original={record.turnId}
            emphasis="quiet" density="compact"
            execution={record.submitting ? 'pending' : 'idle'}
            onActivate={() => { void submitCurrentTurnDirection(key); }}>
            {t('chat.direction.checkOriginal')}
          </Button>
        </div>
      )}
      {record.errorKey && <p role="alert">{t(record.errorKey)}</p>}
        </div>
      ))}
    </div>
  );
}
