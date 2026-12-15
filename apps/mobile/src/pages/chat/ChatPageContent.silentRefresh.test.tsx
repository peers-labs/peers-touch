import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';

import { ChatConversationListPageContent } from './ChatPageContent';

vi.mock('../../app/mobileI18n', () => ({
  useMobileI18n: () => ({ t: (key: string) => key }),
}));

function renderList(loading: boolean) {
  return renderToStaticMarkup(
    <UIProvider theme="light">
      <ChatConversationListPageContent
        query=""
        items={[]}
        conversationCount={0}
        loading={loading}
        localError=""
        socialError=""
        groupError=""
        onQueryChange={() => undefined}
        onStartConversation={() => undefined}
        onOpenConversation={() => undefined}
        onMarkConversationUnread={() => undefined}
        onHideConversation={() => undefined}
        onDeleteConversation={() => undefined}
      />
    </UIProvider>,
  );
}

describe('Chat conversation list silent refresh contract', () => {
  it('does not show a full-page spinner when a background refresh is not the initial load', () => {
    // ChatPage now feeds initialLoading only; a 30s background reconcile
    // keeps it false, so the empty/list tree is never swapped into a Spin.
    const html = renderList(false);
    expect(html).not.toContain('aria-busy="true"');
    expect(html).toContain('chat.list-empty');
  });

  it('shows the spinner surface only while the initial load is unresolved', () => {
    const html = renderList(true);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('chat.list-loading');
  });
});
