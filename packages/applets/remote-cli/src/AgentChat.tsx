import { useState, useRef, useEffect, useCallback } from 'react';
import { Flex, Markdown, Tag } from '@peers-touch/ui';
import { Play, Bot, User } from 'lucide-react';
import { api } from './api';
import { MessageComposer } from './components/MessageComposer';
import type { AgentMessage, AgentResponse } from './types';

interface AgentChatProps {
  sessionId: string | null;
  onRunCommand?: (cmd: string) => void;
}

export function AgentChat({ sessionId, onRunCommand }: AgentChatProps) {
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = useCallback(
    async (text: string) => {
      if (loading) return;

      const userMsg: AgentMessage = {
        role: 'user',
        content: text,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, userMsg]);
      setLoading(true);

      try {
        // Build history from previous messages (last 10)
        const recent = messages.slice(-10);
        const history = recent.map((m) => ({
          role: m.role,
          content: m.role === 'assistant' ? m.content : m.content,
        }));

        const resp = await api.appletAction<AgentResponse>('agent-chat', {
          session_id: sessionId || '',
          message: text,
          history,
        });

        const assistantMsg: AgentMessage = {
          role: 'assistant',
          content: resp.text,
          commands: resp.commands,
          timestamp: Date.now(),
        };
        setMessages((prev) => [...prev, assistantMsg]);
      } catch (e: any) {
        const errMsg: AgentMessage = {
          role: 'assistant',
          content: `Error: ${e.message}`,
          timestamp: Date.now(),
        };
        setMessages((prev) => [...prev, errMsg]);
      } finally {
        setLoading(false);
      }
    },
    [sessionId, messages, loading],
  );

  return (
    <Flex
      style={{
        height: '100%',
        background: 'var(--pt-surface)',
      }}
    >
      {/* Header */}
      <Flex
        direction="row"
        align="center"
        gap={8}
        style={{
          padding: '10px 16px',
          borderBottom: '1px solid var(--pt-border)',
          flexShrink: 0,
        }}
      >
        <Bot size={18} color="var(--pt-primary)" />
        <span style={{ fontWeight: 600, fontSize: 14 }}>CLI Agent</span>
        {!sessionId && (
          <Tag tone="warning" style={{ marginLeft: 'auto', fontSize: 11 }}>
            No session
          </Tag>
        )}
      </Flex>

      {/* Messages */}
      <Flex
        style={{
          flex: 1,
          overflow: 'auto',
          padding: '12px 16px',
          gap: 16,
        }}
      >
        {messages.length === 0 && (
          <Flex
            align="center"
            justify="center"
            style={{ flex: 1, color: 'var(--pt-muted)', textAlign: 'center', padding: 24 }}
          >
            <Bot size={40} strokeWidth={1.2} style={{ marginBottom: 12, opacity: 0.4 }} />
            <div style={{ fontSize: 13 }}>
              Ask me about commands, troubleshooting, or to analyze terminal output.
            </div>
          </Flex>
        )}
        {messages.map((msg, i) => (
          <Flex key={i} gap={6}>
            <Flex direction="row" align="center" gap={6}>
              {msg.role === 'user' ? (
                <User size={14} color="var(--pt-secondary)" />
              ) : (
                <Bot size={14} color="var(--pt-primary)" />
              )}
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: msg.role === 'user' ? 'var(--pt-secondary)' : 'var(--pt-primary)',
                }}
              >
                {msg.role === 'user' ? 'You' : 'CLI Agent'}
              </span>
            </Flex>

            {msg.role === 'user' ? (
              <div
                style={{
                  fontSize: 13,
                  color: 'var(--pt-text)',
                  padding: '8px 12px',
                  background: 'var(--pt-subtle)',
                  borderRadius: 'var(--pt-radius-md)',
                }}
              >
                {msg.content}
              </div>
            ) : (
              <div
                style={{
                  fontSize: 13,
                  padding: '8px 12px',
                  background: 'var(--pt-subtle)',
                  borderRadius: 'var(--pt-radius-md)',
                }}
              >
                <Markdown content={msg.content} style={{ fontSize: 13 }} />
              </div>
            )}

            {/* Command suggestions */}
            {msg.commands && msg.commands.length > 0 && (
              <Flex gap={4} style={{ paddingLeft: 4 }}>
                {msg.commands.map((cmd, ci) => (
                  <Flex
                    key={ci}
                    direction="row"
                    align="center"
                    gap={6}
                    style={{
                      padding: '4px 10px',
                      background: 'var(--pt-subtle)',
                      borderRadius: 'var(--pt-radius-sm)',
                      cursor: 'pointer',
                      fontSize: 12,
                      fontFamily:
                        'SFMono-Regular, Consolas, "Liberation Mono", Menlo, monospace',
                      transition: 'background 0.15s',
                    }}
                    onClick={() => onRunCommand?.(cmd)}
                    onMouseEnter={(e) => {
                      (e.currentTarget as HTMLElement).style.background = 'var(--pt-primarySubtle)';
                    }}
                    onMouseLeave={(e) => {
                      (e.currentTarget as HTMLElement).style.background = 'var(--pt-subtle)';
                    }}
                  >
                    <Play size={11} color="var(--pt-primary)" />
                    <span style={{ color: 'var(--pt-text)' }}>{cmd}</span>
                  </Flex>
                ))}
              </Flex>
            )}
          </Flex>
        ))}
        <div ref={bottomRef} />
      </Flex>

      {/* Input */}
      <div style={{ padding: '8px 12px', borderTop: '1px solid var(--pt-border)' }}>
        <MessageComposer
          onSend={handleSend}
          loading={loading}
          placeholder={sessionId ? 'Ask the CLI agent...' : 'Connect to a server first...'}
          disabled={!sessionId}
        />
      </div>
    </Flex>
  );
}
