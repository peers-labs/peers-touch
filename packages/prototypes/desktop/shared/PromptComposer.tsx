import type { CSSProperties, ReactNode } from 'react';
import { Button, Flex } from '@peers-touch/ui';
import { ArrowUp, ChevronDown, Image as ImageIcon, Slash, Square } from 'lucide-react';

const COMPOSER_COLORS = {
  border: 'var(--pt-borderStrong)',
  borderSoft: 'var(--pt-border)',
  primaryDisabled: 'var(--pt-primarySubtle)',
  textTertiary: 'var(--pt-muted)',
  toolButtonShadow: 'var(--pt-shadow-rest)',
} as const;

export interface PromptComposerProps {
  value?: string;
  onChange?: (value: string) => void;
  onSend?: () => void;
  onStop?: () => void;
  isStreaming?: boolean;
  placeholder?: string;
  modelLabel?: string;
  modelNode?: ReactNode;
  trailingTools?: ReactNode;
  maxWidth?: number | string;
  minHeight?: number;
  sendDisabled?: boolean;
  density?: 'comfortable' | 'compact';
}

export function PromptComposer({
  value,
  onChange,
  onSend,
  onStop,
  isStreaming = false,
  placeholder = 'Help you write code, debugs, optimize performance and other development work, deliver production-ready code.',
  modelLabel = 'GPT-5.5',
  modelNode,
  trailingTools,
  maxWidth = 1068,
  minHeight,
  sendDisabled = !value,
  density = 'comfortable',
}: PromptComposerProps) {
  const compact = density === 'compact';
  const resolvedMinHeight = minHeight ?? (compact ? 92 : 124);
  const toolSize = compact ? 28 : 38;
  const sendSize = compact ? 34 : 42;
  const iconSize = compact ? 13 : 17;
  const sendIconSize = compact ? 16 : 20;
  const modelControl = modelNode ?? (
    <Button
      actionId="prompt-composer.model"
      aria-label="Select model"
      style={{
        height: compact ? 28 : 34,
        border: 0,
        background: 'transparent',
        color: 'var(--pt-secondary)',
        display: 'inline-flex',
        alignItems: 'center',
        gap: compact ? 3 : 5,
        fontSize: compact ? 13 : 15,
        cursor: 'pointer',
        padding: compact ? '0 4px' : '0 8px',
        maxWidth: '100%',
        lineHeight: 1,
      }}
    >
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1 }}>{modelLabel}</span>
      <ChevronDown size={compact ? 12 : 14} color={COMPOSER_COLORS.textTertiary} style={{ flexShrink: 0 }} />
    </Button>
  );

  const toolButtonStyle: CSSProperties = {
    width: toolSize,
    height: toolSize,
    borderRadius: toolSize <= 28 ? 8 : 10,
    border: `1px solid ${COMPOSER_COLORS.borderSoft}`,
    background: 'var(--pt-surface)',
    color: 'var(--pt-text)',
    boxShadow: COMPOSER_COLORS.toolButtonShadow,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    cursor: 'pointer',
  };

  const sendButtonStyle: CSSProperties = {
    width: sendSize,
    height: sendSize,
    borderRadius: compact ? 10 : 12,
    border: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    background: isStreaming ? 'var(--pt-danger)' : sendDisabled ? COMPOSER_COLORS.primaryDisabled : 'var(--pt-primary)',
    color: isStreaming ? 'var(--pt-onPrimary)' : sendDisabled ? COMPOSER_COLORS.textTertiary : 'var(--pt-onPrimary)',
    cursor: sendDisabled && !isStreaming ? 'default' : 'pointer',
  };

  return (
    <section
      style={{
        width: typeof maxWidth === 'number' ? `min(${maxWidth}px, 100%)` : maxWidth,
        minHeight: resolvedMinHeight,
        margin: '0 auto',
        border: `1px solid ${COMPOSER_COLORS.border}`,
        borderRadius: compact ? 18 : 22,
        background: 'var(--pt-surface)',
        boxSizing: 'border-box',
        padding: compact ? '12px 14px 10px' : '18px 18px 14px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: compact ? 8 : 14,
      }}
    >
      <style>
        {`
          .pt-prompt-composer-input::placeholder {
            color: ${COMPOSER_COLORS.textTertiary};
            opacity: 1;
            font-weight: 400;
          }
        `}
      </style>
      <textarea
        className="pt-prompt-composer-input"
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !sendDisabled && !isStreaming) {
            event.preventDefault();
            onSend?.();
          }
        }}
        placeholder={placeholder}
        rows={2}
        style={{
          width: '100%',
          minHeight: compact ? 34 : 48,
          maxHeight: 190,
          border: 0,
          outline: 'none',
          resize: 'none',
          color: 'var(--pt-text)',
          fontSize: compact ? 14 : 16,
          lineHeight: 1.5,
          fontFamily: 'inherit',
          background: 'transparent',
          boxSizing: 'border-box',
          padding: 0,
        }}
      />

      <Flex direction="row" align="center" gap={compact ? 8 : 16}>
        <Flex direction="row" align="center" gap={compact ? 8 : 10}>
          <Button actionId="prompt-composer.slash" label="Slash commands" style={toolButtonStyle}>
            <Slash size={iconSize} />
          </Button>
          <Button actionId="prompt-composer.image" label="Add image" style={toolButtonStyle}>
            <ImageIcon size={iconSize} />
          </Button>
        </Flex>

        <div style={{ flex: 1, minWidth: compact ? 8 : 20 }} />

        <div style={{ minWidth: 0, display: 'flex', justifyContent: 'flex-end', overflow: 'hidden' }}>
          {modelControl}
        </div>

        <Flex direction="row" align="center" gap={compact ? 8 : 18} justify="flex-end">
          {trailingTools}
          {isStreaming ? (
            <Button actionId="prompt-composer.stop" label="Stop" onActivate={onStop} style={sendButtonStyle}>
              <Square size={sendIconSize} />
            </Button>
          ) : (
            <Button
              actionId="prompt-composer.send"
              label="Send"
              onActivate={() => {
                if (!sendDisabled) onSend?.();
              }}
              availability={sendDisabled ? { kind: 'disabled', reason: 'Enter a message to send' } : undefined}
              style={sendButtonStyle}
            >
              <ArrowUp size={sendIconSize} />
            </Button>
          )}
        </Flex>
      </Flex>
    </section>
  );
}
