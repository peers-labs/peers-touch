import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SearchKind, SearchZone, type ResultItem } from '../../gen/proto/domain/search/search_pb';
import { SearchResultMeta } from './SearchResultMeta';

const profile = vi.hoisted(() => ({
  sender: '消息发送者',
  contact: '私聊联系人',
  author: '动态作者',
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => ({
      'search.unknownAuthor': '未知作者', 'search.kind.socialPost': '动态',
      'search.kind.socialComment': '评论', 'search.zone.device': '本机',
      'search.zone.station': '站点', 'search.zone.federation': '联邦',
    })[key] ?? key,
    i18n: { language: 'zh-CN' },
  }),
}));
vi.mock('../../store/socialChat', () => ({
  useSocialChatStore: (select: (state: unknown) => unknown) => select({
    currentUserPtid: 'me', currentUserProfile: { displayName: '自己' },
    peerProfiles: { author: { display_name: profile.author } },
    conversations: [{ conversationId: 'conversation', kind: 1 }],
    getIMSenderProfile: () => ({ name: profile.sender }),
  }),
}));

function render(kind: SearchKind, overrides: Partial<ResultItem> = {}) {
  return renderToStaticMarkup(<SearchResultMeta item={{
    kind, zone: SearchZone.DEVICE_E2EE, authorPtid: 'author',
    conversationTitle: profile.contact, createdAtUnixMs: 1796025600000n,
    resource: { conversationId: 'conversation' },
    ...overrides,
  } as ResultItem} />);
}

describe('Search metadata from existing identity projections', () => {
  it('shows the message sender once and excludes the private contact and source label', () => {
    const html = render(SearchKind.MESSAGE);
    expect(html).toContain('消息发送者');
    expect(html).not.toContain(profile.contact);
    expect(html).not.toContain('本机');
    expect(html.match(/title=/g)).toHaveLength(2);
  });

  it('uses the unknown-author fallback when the sender projection is missing', () => {
    profile.sender = '';
    try {
      const html = render(SearchKind.MESSAGE);
      expect(html).toContain('未知作者');
      expect(html).not.toContain(profile.contact);
    } finally {
      profile.sender = '消息发送者';
    }
  });

  it.each([
    [SearchKind.SOCIAL_POST, '动态'],
    [SearchKind.SOCIAL_COMMENT, '评论'],
  ])('keeps social author, kind and original source metadata for kind %s', (kind, label) => {
    const html = render(kind, { zone: SearchZone.STATION });
    expect(html).toContain(profile.author);
    expect(html).toContain(label);
    expect(html).toContain('站点');
    expect(html).not.toContain(profile.contact);
    expect(html).not.toContain(profile.sender);
    expect(html.match(/title=/g)).toHaveLength(2);
  });
});
