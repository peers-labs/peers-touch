import { useState } from 'react';
import { Button, Icon, Text } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';

/**
 * ThinkingView — the turn reasoning projection.
 *
 * While reasoning is live it stays a quiet, borderless two-line status:
 * a spinning "Thinking" label and only the latest reasoning line on one
 * ellipsis row. It never expands into a panel or competes with the reading
 * column. Once the turn completes it collapses to a single lightweight
 * disclosure entry; the full reasoning is available only on explicit expand.
 */
function lastReasoningLine(text: string): string {
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
  return lines.at(-1) ?? text;
}

export function ThinkingView({ thinking, done }: { thinking: string; done: boolean }) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [open, setOpen] = useState(false);
  const latest = lastReasoningLine(thinking);

  if (!done) {
    return (
      <div className="pa-thinking pa-thinking--live" data-pt-thinking="live">
        <div className="pa-thinking__label">
          <Icon iconId="loading" size={13} className="pa-thinking__spin" />
          <Text tone="muted" className="pa-thinking__label-text">
            {t('agent.message.thinkingLiveLabel')}
          </Text>
        </div>
        <div className="pa-thinking__latest" title={latest} data-pt-thinking-latest>
          {latest}
        </div>
      </div>
    );
  }

  return (
    <div className="pa-thinking" data-pt-thinking={open ? 'open' : 'closed'}>
      <Button
        actionId="thinking.toggle"
        emphasis="quiet"
        className="pa-thinking__toggle"
        aria-expanded={open}
        data-pt-thinking-toggle
        onActivate={() => setOpen(value => !value)}
        leading={(
          <Icon
            iconId="chevron-right"
            size={13}
            className="pa-thinking__chevron"
            data-open={open || undefined}
          />
        )}
      >
        <Text tone="secondary" className="pa-thinking__label-text">
          {t('agent.message.thinking')}
        </Text>
      </Button>
      {open && (
        <Text tone="secondary" className="pa-thinking__full" data-pt-thinking-full>
          {thinking}
        </Text>
      )}
    </div>
  );
}
