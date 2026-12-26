import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ThinkingView } from '@peers-touch/ui-composite';

function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export interface TurnThinkingProps {
  /** Raw streamed reasoning text (used for the live latest line / full trace). */
  thinking?: string | null;
  /** False while the turn is actively streaming reasoning. */
  done?: boolean;
  /** Operation run state; reconnecting states swap the live label. */
  runState?: string;
  startedAt?: number | null;
}

/**
 * Desktop host adapter for the promoted shared ThinkingView. It owns the
 * host-specific live clock and reconnect wording; the visual structure (spinner
 * + latest line while live, single disclosure when done) is the shared
 * prototype promotion, so there is no second thinking rendering.
 */
export function TurnThinking({ thinking, done = false, runState, startedAt }: TurnThinkingProps) {
  const { t } = useTranslation('chat');
  const [now, setNow] = useState(() => Date.now());

  const isReconnecting = runState === 'reconciling'
    || runState === 'connection_lost'
    || runState === 'reconnecting'
    || runState === 'replaying'
    || runState === 'recovery_failed';

  useEffect(() => {
    if (done || !startedAt) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [done, startedAt]);

  const elapsed = startedAt && !done
    ? formatElapsed(Math.max(0, now - startedAt))
    : null;

  // Completed turns without any reasoning text have nothing to disclose.
  if (done && !thinking) return null;

  return (
    <ThinkingView
      thinking={thinking}
      done={done}
      liveLabel={isReconnecting ? t('chat.tray.reconciling') : t('chat.thinking.title')}
      thinkingLabel={t('chat.message.thinking.title')}
      trailing={elapsed
        ? <span className="sc-turn-thinking__elapsed" aria-hidden>{elapsed}</span>
        : undefined}
    />
  );
}
