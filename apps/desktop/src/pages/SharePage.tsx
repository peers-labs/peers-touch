import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Center, Flex, Spin } from '@peers-touch/ui';
import { Bot, User } from 'lucide-react';
import { LazyMarkdown as Markdown } from '../components/LazyMarkdown';

interface SharedMessage {
  id: string;
  role: string;
  content: string;
  model?: string;
  created_at: string;
}

interface SharedData {
  share_id: string;
  title: string;
  messages: SharedMessage[];
}

const BASE_URL = import.meta.env.VITE_API_URL || '/api';

async function fetchSharedSession(token: string): Promise<SharedData> {
  const res = await fetch(`${BASE_URL}/share/${token}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || 'Not found');
  }
  return res.json();
}

export default function SharePage({ token }: { token: string }) {
  const { t } = useTranslation('share');
  const [data, setData] = useState<SharedData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchSharedSession(token)
      .then(setData)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) {
    return (
      <Center height="100vh" width="100%">
        <Spin size="large" />
      </Center>
    );
  }

  if (error || !data) {
    return (
      <Center height="100vh" width="100%">
        <Flex align="center" gap={16} style={{ maxWidth: 400, width: '100%' }}>
          <Alert
            tone="danger"
            title={t('share.notFound.title')}
            description={error || t('share.notFound.desc')}
          />
        </Flex>
      </Center>
    );
  }

  const visibleMessages = data.messages.filter((m) => m.role !== 'system' && m.role !== 'tool');

  return (
    <Flex
      height="100vh"
      width="100%"
      style={{ background: 'var(--pt-canvas)' }}
    >
      {/* Header */}
      <Flex
        direction="row"
        align="center"
        justify="center"
        gap={12}
        style={{
          padding: '12px 24px',
          borderBottom: '1px solid var(--pt-border)',
          background: 'var(--pt-surface)',
        }}
      >
        <Bot size={24} style={{ color: 'var(--pt-primary)' }} />
        <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--pt-text)' }}>
          {t('share.brand')}
        </span>
      </Flex>

      {/* Content */}
      <Flex flex={1} style={{ overflow: 'auto' }}>
        <Flex
          style={{
            maxWidth: 800,
            width: '100%',
            margin: '0 auto',
            padding: '24px 16px',
          }}
          gap={8}
        >
          {/* Title */}
          <Center style={{ marginBottom: 16 }}>
            <h2
              style={{
                fontSize: 20,
                fontWeight: 600,
                color: 'var(--pt-text)',
                margin: 0,
                textAlign: 'center',
              }}
            >
              {data.title || t('share.conversation.title')}
            </h2>
          </Center>

          {/* Messages */}
          {visibleMessages.map((msg) => (
            <Flex
              key={msg.id}
              direction="row"
              gap={12}
              style={{
                padding: '16px 0',
              }}
            >
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: '50%',
                  background:
                    msg.role === 'user'
                      ? 'var(--pt-primary)'
                      : 'var(--pt-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {msg.role === 'user' ? (
                  <User size={18} color="#fff" />
                ) : (
                  <Bot size={18} color="var(--pt-primary)" />
                )}
              </div>
              <Flex flex={1} style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--pt-muted)',
                    marginBottom: 4,
                    fontWeight: 500,
                  }}
                >
                  {msg.role === 'user' ? t('share.conversation.you') : t('share.conversation.assistant')}
                  {msg.model && (
                    <span style={{ marginLeft: 8, fontWeight: 400 }}>{msg.model}</span>
                  )}
                </div>
                <Markdown content={msg.content} style={{ fontSize: 14 }} />
              </Flex>
            </Flex>
          ))}
        </Flex>
      </Flex>

      {/* Footer disclaimer */}
      <Center
        style={{
          padding: '12px 24px',
          borderTop: '1px solid var(--pt-border)',
          opacity: 0.6,
        }}
      >
        <span style={{ fontSize: 12, color: 'var(--pt-muted)' }}>
          {t('share.conversation.disclaimer')}
        </span>
      </Center>
    </Flex>
  );
}
