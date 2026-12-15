import type { CSSProperties } from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { theme } from 'antd';
import { useTranslation } from 'react-i18next';

const CONTROL_SIZE = 36;

interface SendControlProps {
  /** A turn is currently running (streaming or queued admission). */
  isStreaming: boolean;
  /** No runnable draft/attachment and the composer is not send-ready. */
  disabled: boolean;
  /** The composer holds text or attachments the user can send/queue. */
  hasDraft: boolean;
  /** Idle send: admit the next request immediately. */
  onSend: () => void;
  /** Streaming send with a draft: admit behind the running turn (FIFO). */
  onQueue: () => void;
  /** Cancel the running turn. */
  onStop: () => void;
}

const iconButtonStyle: CSSProperties = {
  width: CONTROL_SIZE,
  height: CONTROL_SIZE,
  borderRadius: 11,
  border: 'none',
  padding: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
};

/**
 * Single send/stop control.
 *
 * The same button morphs with the reading state instead of showing three
 * competing actions (stop + queue + send):
 * - idle: Send (arrow)
 * - running with an empty composer: Stop (square)
 * - running while a draft is present: Send/Queue (arrow) — the draft is
 *   admitted behind the active turn through the server FIFO.
 *
 * Keeping the send selector stable lets both keyboard and acceptance flows
 * address one control; `data-pt-agent-stop` is present exactly when the
 * visible action is cancellation.
 */
export function SendControl({
  isStreaming, disabled, hasDraft, onSend, onQueue, onStop,
}: SendControlProps) {
  const { token } = theme.useToken();
  const { t } = useTranslation('chat');

  if (isStreaming && !hasDraft) {
    return (
      <button
        type="button"
        aria-label={t('chat.input.stop')}
        title={t('chat.input.stop')}
        data-pt-agent-stop
        onClick={onStop}
        style={{
          ...iconButtonStyle,
          background: token.colorError,
          color: '#ffffff',
          cursor: 'pointer',
        }}
      >
        <Square size={15} fill="currentColor" strokeWidth={0} />
      </button>
    );
  }

  const queueing = isStreaming && hasDraft;
  const label = queueing ? t('chat.queue.add') : t('chat.input.send');

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-pt-agent-composer-send
      data-pt-agent-composer-queue={queueing || undefined}
      onClick={queueing ? onQueue : onSend}
      disabled={disabled}
      aria-disabled={disabled}
      style={{
        ...iconButtonStyle,
        background: disabled ? token.colorFillTertiary : token.colorPrimary,
        color: disabled ? token.colorTextQuaternary : token.colorTextLightSolid,
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      <ArrowUp size={17} strokeWidth={2.4} />
    </button>
  );
}
