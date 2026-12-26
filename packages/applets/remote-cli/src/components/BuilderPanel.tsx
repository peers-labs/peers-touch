import { useState } from 'react';
import { Button, Empty, TextField, Flex, Paragraph } from '@peers-touch/ui';
import { ChevronLeft, SendHorizontal } from 'lucide-react';

interface BuilderPanelProps {
  agentName: string;
  scope?: string;
  welcomeTitle?: string;
  welcomeDescription?: string;
  welcomeAvatar?: string;
  suggestQuestions?: string[];
  contextPayload?: Record<string, unknown>;
  expand: boolean;
  onExpandChange?: (expand: boolean) => void;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  disabled?: boolean;
  disabledMessage?: string;
}

export function BuilderPanel({
  agentName,
  welcomeTitle = 'Agent',
  welcomeDescription,
  suggestQuestions = [],
  expand,
  onExpandChange,
  defaultWidth = 360,
  minWidth = 260,
  maxWidth = 640,
  disabled = false,
  disabledMessage,
}: BuilderPanelProps) {
  const [input, setInput] = useState('');
  const width = Math.min(Math.max(defaultWidth, minWidth), maxWidth);

  if (!expand) return null;

  return (
    <div
      style={{
        width,
        flexShrink: 0,
        borderLeft: '1px solid var(--pt-border)',
        background: 'var(--pt-surface)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <Flex
        direction="row"
        align="center"
        gap={8}
        style={{ padding: '10px 12px', borderBottom: '1px solid var(--pt-border)' }}
      >
        <span style={{ fontWeight: 600, fontSize: 13 }}>{welcomeTitle}</span>
        <span style={{ fontSize: 11, color: 'var(--pt-muted)' }}>{agentName}</span>
        <Button
          actionId="builder-panel.collapse"
          emphasis="quiet"
          density="compact"
          leading={<ChevronLeft size={14} />}
          aria-label="Collapse panel"
          style={{ marginLeft: 'auto' }}
          onActivate={() => onExpandChange?.(false)}
        />
      </Flex>
      <div style={{ flex: 1, overflow: 'auto', padding: 14 }}>
        {disabled ? (
          <Empty description={disabledMessage || 'Unavailable'} />
        ) : (
          <>
            <Paragraph tone="secondary" style={{ marginTop: 0, fontSize: 12 }}>
              {welcomeDescription}
            </Paragraph>
            {suggestQuestions.map((q) => (
              <Button
                key={q}
                actionId={`builder-panel.suggest-${q}`}
                density="compact"
                emphasis="secondary"
                style={{ marginRight: 8, marginBottom: 8 }}
                onActivate={() => setInput(q)}
              >
                {q}
              </Button>
            ))}
          </>
        )}
      </div>
      <Flex
        direction="row"
        gap={8}
        align="flex-end"
        style={{ borderTop: '1px solid var(--pt-border)', padding: 10 }}
      >
        <TextField
          value={input}
          onValueChange={setInput}
          placeholder={disabled ? disabledMessage : 'Ask agent...'}
          disabled={disabled}
          style={{ flex: 1 }}
          onEnter={() => setInput('')}
        />
        <Button
          actionId="builder-panel.send"
          emphasis="primary"
          leading={<SendHorizontal size={14} />}
          aria-label="Send"
          availability={disabled || !input.trim() ? { kind: 'disabled', reason: disabled ? disabledMessage ?? 'Unavailable' : 'Type a message' } : undefined}
          onActivate={() => setInput('')}
        />
      </Flex>
    </div>
  );
}
