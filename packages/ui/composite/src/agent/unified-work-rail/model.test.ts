import { describe, expect, it } from 'vitest';
import { latestMessagePreview, rankAgents, toPlainPreview, touchAgentUsage } from './index';

describe('rankAgents (shared canonical ordering)', () => {
  it('keeps the system-owned Peer first regardless of pin/recency', () => {
    const ordered = rankAgents([
      { id: 'a', pinned: true, lastUsedAt: 999 },
      { id: 'peer', systemOwned: true, lastUsedAt: 1 },
      { id: 'b', lastUsedAt: 500 },
    ]);
    expect(ordered.map(a => a.id)).toEqual(['peer', 'a', 'b']);
  });

  it('orders pinned before recent and breaks ties by id', () => {
    const ordered = rankAgents([
      { id: 'z', lastUsedAt: 100 },
      { id: 'm', pinned: true, lastUsedAt: 1 },
      { id: 'a', lastUsedAt: 200 },
      { id: 'b', lastUsedAt: 200 },
    ]);
    expect(ordered.map(a => a.id)).toEqual(['m', 'a', 'b', 'z']);
  });

  it('does not mutate the input', () => {
    const input = [{ id: 'b' }, { id: 'a' }];
    const snapshot = [...input];
    rankAgents(input);
    expect(input).toEqual(snapshot);
  });

  it('touchAgentUsage updates recency without dropping fields', () => {
    const next = touchAgentUsage([{ id: 'a', pinned: true }, { id: 'b' }], 'b', 42);
    expect(next[1]).toMatchObject({ id: 'b', lastUsedAt: 42 });
    expect(next[0].pinned).toBe(true);
  });
});

describe('toPlainPreview / latestMessagePreview', () => {
  it('strips markdown while preserving identifiers', () => {
    expect(toPlainPreview('完成 **OAuth**，见 [文档](https://x/a)。')).toBe('完成 OAuth，见 文档。');
    expect(toPlainPreview('核对 client_id 与 refresh_token、auth/oauth-scopes.md'))
      .toBe('核对 client_id 与 refresh_token、auth/oauth-scopes.md');
  });

  it('truncates with an ellipsis at the configured max', () => {
    const out = toPlainPreview('字'.repeat(200));
    expect(out).toHaveLength(161);
    expect(out.endsWith('…')).toBe(true);
  });

  it('picks the newest non-empty message, skipping blank trailing turns', () => {
    expect(latestMessagePreview([
      { role: 'user', content: '问' },
      { role: 'assistant', content: '答' },
      { role: 'user', content: '   ' },
      { role: 'user', content: '继续 scope' },
    ])).toBe('继续 scope');
  });

  it('returns empty string when no message has text', () => {
    expect(latestMessagePreview([{ content: '' }, { role: 'assistant' }])).toBe('');
  });
});
