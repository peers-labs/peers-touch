import { IconButton } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import type { ComposerSendMode } from './SendModeToggle';

interface SendControlProps {
  /** A turn is currently running (streaming or queued admission). */
  isStreaming: boolean;
  /** No runnable draft/attachment and the composer is not send-ready. */
  disabled: boolean;
  /** The composer holds text or attachments the user can send/queue. */
  hasDraft: boolean;
  /** Running-turn delivery mode; defaults to FIFO queue. */
  mode?: ComposerSendMode;
  /** Idle send: admit the next request immediately. */
  onSend: () => void;
  /** Streaming send with a draft: admit behind the running turn (FIFO). */
  onQueue: () => void;
  /** Steer mode: submit a turn direction at the next tool boundary. */
  onSteer?: () => void;
  /** Steer is currently blocked (boundary closed, attachments, etc.). */
  steerDisabled?: boolean;
  /** Localized reason shown on the steer control while blocked. */
  steerReason?: string;
  /** Cancel the running turn. */
  onStop: () => void;
}

/**
 * Single send/stop control on the canonical composer dock geometry
 * (peers-ui IconButton appearance="composer", matching the north-star
 * prototype). The same control morphs with the reading state instead of
 * showing three competing actions (stop + queue + send):
 * - idle: Send (paper-plane)
 * - running with an empty composer: Stop (square)
 * - running while a draft is present: Send/Queue — the draft is admitted
 *   behind the active turn through the server FIFO.
 *
 * Keeping the send selector stable lets both keyboard and acceptance flows
 * address one control; `data-pt-agent-stop` is present exactly when the
 * visible action is cancellation.
 */
export function SendControl({
  isStreaming, disabled, hasDraft, mode = 'queue', onSend, onQueue,
  onSteer, steerDisabled = false, steerReason, onStop,
}: SendControlProps) {
  const { t } = useTranslation('chat');

  if (isStreaming && !hasDraft) {
    return (
      <IconButton
        actionId="agent.stop"
        iconId="square"
        iconSize={15}
        emphasis="primary"
        appearance="composer"
        label={t('chat.input.stop')}
        data-pt-agent-stop
        onActivate={onStop}
      />
    );
  }

  const queueing = isStreaming && hasDraft;
  const steering = queueing && mode === 'steer';
  const label = steering
    ? t('chat.queue.sendSteer')
    : queueing ? t('chat.queue.add') : t('chat.input.send');
  const blocked = disabled || (steering && steerDisabled);
  const reason = steering && steerReason ? steerReason : label;

  return (
    <IconButton
      actionId="agent.composer-send"
      iconId={steering ? 'corner-up-right' : 'send'}
      iconSize={16}
      emphasis="primary"
      appearance="composer"
      label={label}
      data-pt-agent-composer-send
      data-pt-agent-composer-queue={(queueing && !steering) || undefined}
      data-pt-agent-composer-steer={steering || undefined}
      availability={blocked ? { kind: 'disabled', reason } : undefined}
      onActivate={steering ? onSteer : queueing ? onQueue : onSend}
    />
  );
}
