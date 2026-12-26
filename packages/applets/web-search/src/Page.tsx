import { useState, useCallback, useRef, useEffect } from 'react';
import {
  UIProvider,
  FeedbackHost,
  Flex,
  Text,
  Heading,
  Tag,
  Spin,
  Markdown,
} from '@peers-touch/ui';
import {
  Globe,
  Search,
  ArrowLeft,
  Sparkles,
  ExternalLink,
  Pin,
} from 'lucide-react';
import { api } from './api';
import type { SearchResultItem } from './api';
import { MessageComposer } from './components/MessageComposer';
import { feedbackChannel, notifyError } from './feedback';

interface ResearchResult {
  query: string;
  answer?: SearchResultItem;
  sources: SearchResultItem[];
  loading: boolean;
  error?: string;
  timestamp: number;
}

export function WebSearchAppletPage({
  onBack,
  onPin,
  pinned,
}: {
  onBack: () => void;
  onPin?: () => void;
  pinned?: boolean;
}) {
  const [results, setResults] = useState<ResearchResult[]>([]);
  const [researching, setResearching] = useState(false);
  const resultsEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    resultsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [results]);

  const handleResearch = useCallback(
    async (query: string) => {
      if (researching) return;
      setResearching(true);

      const newResult: ResearchResult = {
        query,
        sources: [],
        loading: true,
        timestamp: Date.now(),
      };
      setResults((prev) => [...prev, newResult]);

      try {
        const data = await api.search(query, 'web', 20);

        const items: SearchResultItem[] = data.results || [];
        if (data.groups) {
          for (const g of data.groups) {
            items.push(...g.items);
          }
        }

        const answer = items.find((item) => item.metadata?.type === 'ai_answer');
        const sources = items.filter((item) => item.metadata?.type !== 'ai_answer');

        setResults((prev) =>
          prev.map((r) =>
            r.timestamp === newResult.timestamp
              ? { ...r, answer, sources, loading: false }
              : r,
          ),
        );
      } catch (e: any) {
        setResults((prev) =>
          prev.map((r) =>
            r.timestamp === newResult.timestamp
              ? { ...r, loading: false, error: e.message || 'Research failed' }
              : r,
          ),
        );
        notifyError('Research failed');
      } finally {
        setResearching(false);
      }
    },
    [researching],
  );

  return (
    <UIProvider style={{ height: '100%' }}>
      <Flex style={{ height: '100%', overflow: 'hidden' }}>
        {/* Header */}
        <Flex
          direction="row"
          align="center"
          gap={12}
          style={{
            padding: '12px 20px',
            borderBottom: '1px solid var(--pt-border)',
            background: 'var(--pt-surface)',
            flexShrink: 0,
          }}
        >
          <div
            onClick={onBack}
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: 'var(--pt-secondary)',
              transition: 'all 0.2s',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'var(--pt-subtle)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
            }}
          >
            <ArrowLeft size={18} />
          </div>
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              background: 'linear-gradient(135deg, var(--pt-accent), var(--pt-primary))',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Globe size={18} color="var(--pt-white)" />
          </div>
          <Flex flex={1}>
            <Text strong style={{ fontSize: 14 }}>
              Web Search Agent
            </Text>
            <Text tone="secondary" style={{ fontSize: 11 }}>
              Portal-based AI research with RAG
            </Text>
          </Flex>
          {onPin && (
            <div
              onClick={onPin}
              title={pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                color: pinned ? 'var(--pt-primary)' : 'var(--pt-muted)',
                background: pinned ? 'var(--pt-primarySubtle)' : 'transparent',
                transition: 'all 0.2s',
              }}
              onMouseEnter={(e) => {
                if (!pinned) e.currentTarget.style.background = 'var(--pt-subtle)';
              }}
              onMouseLeave={(e) => {
                if (!pinned) e.currentTarget.style.background = 'transparent';
              }}
            >
              <Pin size={16} />
            </div>
          )}
        </Flex>

        {/* Results area */}
        <Flex
          flex={1}
          style={{ overflow: 'auto', padding: '20px 24px' }}
        >
          {results.length === 0 && (
            <Flex
              align="center"
              justify="center"
              gap={16}
              style={{ flex: 1, minHeight: 360 }}
            >
              <div
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: 18,
                  background: 'linear-gradient(135deg, var(--pt-accent), var(--pt-primary))',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: 'var(--pt-shadow-soft)',
                }}
              >
                <Globe size={32} color="var(--pt-white)" />
              </div>
              <Flex align="center" gap={6}>
                <Heading level={4} style={{ margin: 0 }}>
                  Web Research Agent
                </Heading>
                <Text
                  tone="secondary"
                  style={{ fontSize: 13, textAlign: 'center', maxWidth: 440 }}
                >
                  Ask any question. I'll analyze your curated portal sites,
                  retrieve relevant articles, and synthesize insights with AI.
                  Configure your sites in Settings → Web Search.
                </Text>
              </Flex>
              <Flex direction="row" gap={8} wrap="wrap" justify="center" style={{ maxWidth: 520 }}>
                {[
                  'Latest AI agent frameworks',
                  'Tech industry trends this week',
                  'Open source projects worth watching',
                ].map((s) => (
                  <Tag
                    key={s}
                    onClick={() => handleResearch(s)}
                    style={{
                      cursor: 'pointer',
                      padding: '5px 12px',
                      borderRadius: 16,
                      fontSize: 12,
                      border: '1px solid var(--pt-border)',
                      background: 'var(--pt-surface)',
                    }}
                  >
                    <Search size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                    {s}
                  </Tag>
                ))}
              </Flex>
            </Flex>
          )}

          {results.map((result, idx) => (
            <ResearchResultCard key={idx} result={result} />
          ))}
          <div ref={resultsEndRef} />
        </Flex>

        {/* Composer */}
        <MessageComposer
          onSend={handleResearch}
          loading={researching}
          placeholder="Ask anything — I'll search your portal sites and synthesize insights..."
          autoFocus
          footer={
            <Text tone="secondary" style={{ fontSize: 11 }}>
              Powered by Web Search Agent — analyzes curated portal sites with RAG + LLM
            </Text>
          }
        />
      </Flex>
      <FeedbackHost channel={feedbackChannel} />
    </UIProvider>
  );
}

function ResearchResultCard({ result }: { result: ResearchResult }) {
  return (
    <Flex gap={14} style={{ marginBottom: 28 }}>
      {/* Query */}
      <Flex direction="row" align="center" gap={10}>
        <div
          style={{
            width: 28,
            height: 28,
            borderRadius: 7,
            background: 'var(--pt-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <Search size={14} style={{ color: 'var(--pt-secondary)' }} />
        </div>
        <Text strong style={{ fontSize: 14 }}>
          {result.query}
        </Text>
      </Flex>

      {/* Loading */}
      {result.loading && (
        <Flex
          direction="row"
          align="center"
          gap={12}
          style={{
            padding: '16px 20px',
            borderRadius: 12,
            background: 'linear-gradient(135deg, var(--pt-primarySubtle), var(--pt-surface))',
            border: '1px solid var(--pt-borderStrong)',
          }}
        >
          <Spin size="small" />
          <Flex gap={2}>
            <Text strong style={{ fontSize: 13, color: 'var(--pt-primary)' }}>
              Researching...
            </Text>
            <Text tone="secondary" style={{ fontSize: 12 }}>
              Retrieving from portal sites, analyzing content, synthesizing insights
            </Text>
          </Flex>
        </Flex>
      )}

      {/* Error */}
      {result.error && (
        <Flex
          style={{
            padding: '14px 18px',
            borderRadius: 12,
            background: 'var(--pt-dangerSubtle)',
            border: '1px solid var(--pt-danger)',
          }}
        >
          <Text tone="danger" style={{ fontSize: 13 }}>{result.error}</Text>
        </Flex>
      )}

      {/* AI Answer */}
      {result.answer && (
        <Flex
          gap={10}
          style={{
            padding: '16px 20px',
            borderRadius: 12,
            background: 'linear-gradient(135deg, var(--pt-primarySubtle), var(--pt-surface))',
            border: '1px solid var(--pt-borderStrong)',
          }}
        >
          <Flex direction="row" align="center" gap={6}>
            <Sparkles size={14} style={{ color: 'var(--pt-primary)' }} />
            <Text strong style={{ fontSize: 13, color: 'var(--pt-primary)' }}>
              AI Research Summary
            </Text>
            {result.answer.metadata?.model && (
              <Tag style={{ fontSize: 10, padding: '0 5px', borderRadius: 4, lineHeight: '16px' }}>
                {result.answer.metadata.model}
              </Tag>
            )}
          </Flex>
          <Markdown content={result.answer.snippet} />
        </Flex>
      )}

      {/* Sources */}
      {result.sources.length > 0 && (
        <Flex gap={6}>
          <Flex direction="row" align="center" gap={5}>
            <Globe size={12} style={{ color: 'var(--pt-secondary)' }} />
            <Text
              tone="secondary"
              style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5 }}
            >
              Sources ({result.sources.length})
            </Text>
          </Flex>
          <Flex gap={4}>
            {result.sources.map((source, i) => (
              <a
                key={i}
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                style={{ textDecoration: 'none', color: 'inherit' }}
              >
                <Flex
                  direction="row"
                  align="flex-start"
                  gap={10}
                  style={{
                    padding: '10px 14px',
                    borderRadius: 8,
                    border: '1px solid var(--pt-border)',
                    background: 'var(--pt-surface)',
                    transition: 'all 0.15s',
                    cursor: 'pointer',
                  }}
                  onMouseEnter={(e) => {
                    (e.currentTarget as HTMLElement).style.borderColor = 'var(--pt-primary)';
                  }}
                  onMouseLeave={(e) => {
                    (e.currentTarget as HTMLElement).style.borderColor = 'var(--pt-border)';
                  }}
                >
                  <Text style={{ fontSize: 11, color: 'var(--pt-muted)', fontWeight: 600, width: 18, textAlign: 'center', flexShrink: 0 }}>
                    {i + 1}
                  </Text>
                  <Flex flex={1} style={{ minWidth: 0 }}>
                    <Flex direction="row" align="center" gap={4}>
                      <Text strong truncate style={{ fontSize: 13 }}>
                        {source.title}
                      </Text>
                      <ExternalLink size={11} style={{ color: 'var(--pt-muted)', flexShrink: 0 }} />
                    </Flex>
                    {source.snippet && (
                      <Text tone="secondary" style={{ fontSize: 12, lineHeight: 1.5, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {source.snippet}
                      </Text>
                    )}
                  </Flex>
                </Flex>
              </a>
            ))}
          </Flex>
        </Flex>
      )}
    </Flex>
  );
}
