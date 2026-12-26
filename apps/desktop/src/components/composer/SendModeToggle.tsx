import type { CSSProperties, ReactNode } from 'react';
import { CornerUpRight, ListOrdered } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export type ComposerSendMode = 'queue' | 'steer';

interface SendModeToggleProps {
  mode: ComposerSendMode;
  onModeChange: (mode: ComposerSendMode) => void;
}

const toggleButtonStyle: CSSProperties = {
  height: 28,
  padding: '0 10px',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  border: '1px solid transparent',
  borderRadius: 8,
  fontSize: 12,
  lineHeight: 1,
  whiteSpace: 'nowrap',
  cursor: 'pointer',
};

/**
 * Explicit running-turn send mode, shown next to the send control only while
 * a turn is running and the composer holds a draft. "Queue" keeps the
 * Station-owned FIFO admission path; "Merge into task" submits a turn
 * direction at the next tool boundary. The mode never changes idle send.
 */
export function SendModeToggle({ mode, onModeChange }: SendModeToggleProps) {
  const { t } = useTranslation('chat');

  const options: Array<{
    value: ComposerSendMode;
    label: string;
    hint: string;
    icon: ReactNode;
  }> = [
    {
      value: 'queue',
      label: t('chat.queue.modeQueue'),
      hint: t('chat.queue.modeQueueHint'),
      icon: <ListOrdered size={13} />,
    },
    {
      value: 'steer',
      label: t('chat.queue.modeSteer'),
      hint: t('chat.queue.modeSteerHint'),
      icon: <CornerUpRight size={13} />,
    },
  ];

  return (
    <div
      role="group"
      aria-label={t('chat.queue.sendMode')}
      data-pt-agent-send-mode-group
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 2,
        padding: 2,
        borderRadius: 10,
        background: 'var(--pt-subtle)',
        flexShrink: 0,
      }}
    >
      {options.map((option) => {
        const selected = mode === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            title={option.hint}
            data-pt-agent-send-mode={option.value}
            onClick={() => onModeChange(option.value)}
            style={{
              ...toggleButtonStyle,
              background: selected ? 'var(--pt-surface)' : 'transparent',
              borderColor: selected ? 'var(--pt-border)' : 'transparent',
              color: selected ? 'var(--pt-primary)' : 'var(--pt-secondary)',
              fontWeight: selected ? 600 : 400,
              boxShadow: selected ? 'var(--pt-shadow-rest)' : 'none',
            }}
          >
            {option.icon}
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
