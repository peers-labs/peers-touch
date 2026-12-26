import { useEffect, useState } from 'react';
import {
  Flex,
  Text,
  Heading,
  Tag,
  Switch,
  Spin,
  Empty,
  Popconfirm,
  Button,
  TextField,
} from '@peers-touch/ui';
import { Globe, Plus, Trash2, RefreshCw, ExternalLink } from 'lucide-react';
import { api } from './api';
import { notifyError, notifySuccess } from './feedback';

interface PortalSite {
  url: string;
  name: string;
  tags: string[];
  enabled: boolean;
  added_at: string;
  last_crawl?: string;
  articles: number;
}

export function WebSearchSettings() {
  const [sites, setSites] = useState<PortalSite[]>([]);
  const [loading, setLoading] = useState(true);
  const [addingURL, setAddingURL] = useState('');
  const [adding, setAdding] = useState(false);
  const [crawling, setCrawling] = useState<string | null>(null);

  const loadSites = async () => {
    try {
      const resp = await api.appletAction<{ sites: PortalSite[] }>('list-sites');
      setSites(resp.sites || []);
    } catch {
      // Applet might not be active
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadSites(); }, []);

  const handleAdd = async () => {
    if (!addingURL.trim()) return;
    setAdding(true);
    try {
      await api.appletAction('add-site', { url: addingURL.trim() });
      setAddingURL('');
      notifySuccess('Site added successfully');
      await loadSites();
    } catch (err: any) {
      notifyError(err.message || 'Failed to add site');
    } finally {
      setAdding(false);
    }
  };

  const handleRemove = async (url: string) => {
    try {
      await api.appletAction('remove-site', { url });
      notifySuccess('Site removed');
      await loadSites();
    } catch (err: any) {
      notifyError(err.message || 'Failed to remove site');
    }
  };

  const handleToggle = async (url: string, enabled: boolean) => {
    setSites((prev) => prev.map((s) => s.url === url ? { ...s, enabled } : s));
    try {
      await api.appletAction('toggle-site', { url, enabled });
    } catch (err: any) {
      setSites((prev) => prev.map((s) => s.url === url ? { ...s, enabled: !enabled } : s));
      notifyError(err.message || 'Failed to toggle site');
    }
  };

  const handleCrawl = async (url: string) => {
    setCrawling(url);
    try {
      const resp = await api.appletAction<{ articles: number }>('crawl-site', { url });
      notifySuccess(`Crawled ${resp.articles} articles`);
      await loadSites();
    } catch (err: any) {
      notifyError(err.message || 'Crawl failed');
    } finally {
      setCrawling(null);
    }
  };

  const handleCrawlAll = async () => {
    setCrawling('all');
    try {
      await api.appletAction('crawl-all');
      notifySuccess('Background crawl started');
    } catch (err: any) {
      notifyError(err.message || 'Crawl failed');
    } finally {
      setTimeout(() => {
        setCrawling(null);
        loadSites();
      }, 3000);
    }
  };

  if (loading) {
    return (
      <Flex align="center" justify="center" style={{ padding: 40 }}>
        <Spin />
      </Flex>
    );
  }

  const enabledCount = sites.filter((s) => s.enabled).length;
  const totalArticles = sites.reduce((sum, s) => sum + s.articles, 0);

  return (
    <Flex gap={20} style={{ padding: 24, maxWidth: 700, overflow: 'auto', height: '100%' }}>
      {/* Header */}
      <Flex
        gap={12}
        style={{
          background: 'var(--pt-primarySubtle)',
          borderRadius: 'var(--pt-radius-md)',
          padding: 20,
          border: '1px solid var(--pt-border)',
        }}
      >
        <Flex direction="row" align="center" gap={8}>
          <Globe size={20} style={{ color: 'var(--pt-primary)' }} />
          <Heading level={5} style={{ margin: 0 }}>Portal Sites</Heading>
          <Tag>{enabledCount} active</Tag>
          <Tag tone="info">{totalArticles} articles</Tag>
        </Flex>
        <Text tone="secondary" style={{ fontSize: 13 }}>
          Configure the portal/news sites that the Web Search Agent will crawl and analyze.
          Add your preferred sites — the AI will auto-generate tags based on site content.
        </Text>
      </Flex>

      {/* Add site */}
      <Flex
        direction="row"
        gap={8}
        align="center"
        style={{
          background: 'var(--pt-surface)',
          borderRadius: 'var(--pt-radius-md)',
          padding: '12px 16px',
          border: '1px solid var(--pt-border)',
        }}
      >
        <Plus size={16} style={{ color: 'var(--pt-muted)', flexShrink: 0 }} />
        <TextField
          framing="inline-edit"
          placeholder="Enter site URL (e.g. https://techcrunch.com)"
          value={addingURL}
          onValueChange={setAddingURL}
          onEnter={() => void handleAdd()}
          style={{ flex: 1 }}
        />
        <Button
          actionId="web-search.add-site"
          emphasis="primary"
          density="compact"
          execution={adding ? 'pending' : 'idle'}
          availability={addingURL.trim() ? undefined : { kind: 'disabled', reason: 'Enter a site URL first' }}
          onActivate={() => void handleAdd()}
        >
          Add
        </Button>
      </Flex>

      {/* Crawl all button */}
      <Flex direction="row" justify="flex-end">
        <Button
          actionId="web-search.crawl-all"
          density="compact"
          leading={<RefreshCw size={12} />}
          execution={crawling === 'all' ? 'pending' : 'idle'}
          onActivate={() => void handleCrawlAll()}
        >
          Crawl All Sites
        </Button>
      </Flex>

      {/* Site list */}
      <Flex gap={8}>
        {sites.map((site) => (
          <Flex
            key={site.url}
            gap={8}
            style={{
              background: 'var(--pt-surface)',
              borderRadius: 'var(--pt-radius-md)',
              padding: '14px 16px',
              border: `1px solid ${site.enabled ? 'var(--pt-border)' : 'var(--pt-borderStrong)'}`,
              opacity: site.enabled ? 1 : 0.6,
              transition: 'opacity 0.2s',
            }}
          >
            <Flex direction="row" justify="space-between" align="center">
              <Flex direction="row" gap={10} align="center" style={{ flex: 1, minWidth: 0 }}>
                <Globe size={16} style={{ color: 'var(--pt-primary)', flexShrink: 0 }} />
                <Flex gap={2} style={{ flex: 1, minWidth: 0 }}>
                  <Flex direction="row" gap={6} align="center">
                    <Text strong style={{ fontSize: 14 }}>{site.name}</Text>
                    {site.articles > 0 && (
                      <Tag style={{ fontSize: 10 }}>{site.articles} articles</Tag>
                    )}
                  </Flex>
                  <Text
                    tone="secondary"
                    style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {site.url}
                  </Text>
                </Flex>
              </Flex>

              <Flex direction="row" gap={6} align="center" style={{ flexShrink: 0 }}>
                <Button
                  actionId={`web-search.crawl-${site.url}`}
                  emphasis="quiet"
                  density="compact"
                  leading={<RefreshCw size={13} />}
                  execution={crawling === site.url ? 'pending' : 'idle'}
                  availability={crawling === site.url ? { kind: 'disabled', reason: 'Crawl in progress' } : undefined}
                  title="Crawl now"
                  aria-label={`Crawl ${site.name}`}
                  onActivate={() => void handleCrawl(site.url)}
                />
                <Button
                  actionId={`web-search.open-${site.url}`}
                  emphasis="quiet"
                  density="compact"
                  leading={<ExternalLink size={13} />}
                  title="Open in browser"
                  aria-label={`Open ${site.name} in browser`}
                  onActivate={() => window.open(site.url, '_blank')}
                />
                <Switch
                  checked={site.enabled}
                  onCheckedChange={(checked) => void handleToggle(site.url, checked)}
                  aria-label={`Enable ${site.name}`}
                />
                <Popconfirm
                  actionId={`web-search.remove-${site.url}`}
                  title="Remove this site?"
                  confirmLabel="Remove"
                  cancelLabel="Cancel"
                  onConfirm={() => handleRemove(site.url)}
                >
                  <Button
                    actionId={`web-search.remove-button-${site.url}`}
                    emphasis="quiet"
                    tone="danger"
                    density="compact"
                    leading={<Trash2 size={13} />}
                    title="Remove"
                    aria-label={`Remove ${site.name}`}
                  />
                </Popconfirm>
              </Flex>
            </Flex>

            {/* Tags */}
            {site.tags && site.tags.length > 0 && (
              <Flex direction="row" gap={4} style={{ paddingLeft: 26 }}>
                {site.tags.map((tag) => (
                  <Tag key={tag} style={{ fontSize: 11 }}>{tag}</Tag>
                ))}
              </Flex>
            )}

            {/* Last crawl info */}
            {site.last_crawl && (
              <Text tone="secondary" style={{ fontSize: 11, paddingLeft: 26 }}>
                Last crawled: {new Date(site.last_crawl).toLocaleString()}
              </Text>
            )}
          </Flex>
        ))}
      </Flex>

      {sites.length === 0 && (
        <Empty
          icon={<Globe size={32} style={{ color: 'var(--pt-muted)' }} />}
          description="No portal sites configured"
          style={{ padding: 40 }}
        >
          <Text tone="secondary" style={{ fontSize: 12 }}>
            Add sites above to start researching
          </Text>
        </Empty>
      )}
    </Flex>
  );
}
