import { useCallback, useState } from 'react';
import { Button, TextArea } from '@peers-touch/ui';
import { SendHorizontal } from 'lucide-react';

interface MessageComposerProps {
  onSend: (text: string) => void | Promise<void>;
  loading?: boolean;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  footer?: React.ReactNode;
}

export function MessageComposer({
  onSend,
  loading = false,
  placeholder,
  disabled = false,
  autoFocus = false,
  footer,
}: MessageComposerProps) {
  const [text, setText] = useState('');

  const handleSend = useCallback(async () => {
    const next = text.trim();
    if (!next || loading || disabled) return;
    setText('');
    await onSend(next);
  }, [disabled, loading, onSend, text]);

  const blocked = disabled || !text.trim();

  return (
    <div style={{ borderTop: '1px solid var(--pt-border)', padding: '10px 12px' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <TextArea
          value={text}
          onValueChange={setText}
          placeholder={placeholder}
          autoGrow
          minimumRows={1}
          maximumRows={5}
          autoFocus={autoFocus}
          disabled={disabled}
          onEnter={(event) => {
            if (!event.shiftKey) {
              event.preventDefault();
              void handleSend();
            }
          }}
        />
        <Button
          actionId="composer.send"
          emphasis="primary"
          leading={<SendHorizontal size={14} />}
          execution={loading ? 'pending' : 'idle'}
          availability={blocked ? { kind: 'disabled', reason: 'Enter a message to send' } : undefined}
          onActivate={() => void handleSend()}
        >
          Send
        </Button>
      </div>
      {footer ? <div style={{ marginTop: 8 }}>{footer}</div> : null}
    </div>
  );
}
