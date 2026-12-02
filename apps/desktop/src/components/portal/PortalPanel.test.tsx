import type { PropsWithChildren } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PortalView } from '../../store/portal';
import { PortalPanel } from './PortalPanel';

const fixture = vi.hoisted(() => ({
  portal: { expanded: true, activeView: null as PortalView | null },
  chat: { currentSessionKey: 'current-topic', messages: [{ id: 'source-answer' }] },
  session: { sessionEpoch: 1 },
  artifacts: { byConversationId: {} },
}));
vi.mock('../../store/portal', () => ({
  usePortalStore: (selector: (state: typeof fixture.portal) => unknown) => selector(fixture.portal),
  resolveTurnReceiptRecovery: () => undefined,
}));
vi.mock('../../store/chat', () => ({
  useChatStore: (selector: (state: typeof fixture.chat) => unknown) => selector(fixture.chat),
}));
vi.mock('../../store/session', () => ({
  useSessionStore: (selector: (state: typeof fixture.session) => unknown) => selector(fixture.session),
}));
vi.mock('../../store/chatArtifacts', () => ({
  useChatArtifactStore: (selector: (state: typeof fixture.artifacts) => unknown) => selector(fixture.artifacts),
}));
vi.mock('react-layout-kit', () => ({
  Flexbox: ({ children, ...props }: PropsWithChildren) => <div {...props}>{children}</div>,
}));
vi.mock('@lobehub/ui', () => ({
  DraggablePanel: ({ children }: PropsWithChildren) => <aside>{children}</aside>,
}));
vi.mock('antd', () => ({
  theme: { useToken: () => ({ token: {} }) },
  Drawer: ({ children }: PropsWithChildren) => <aside>{children}</aside>,
}));
vi.mock('./PortalHeader', () => ({ PortalHeader: () => null }));
vi.mock('./views/ThreadView', () => ({
  ThreadView: ({ sessionKey, sourceMessageId }: { sessionKey: string; sourceMessageId: string }) =>
    <div data-thread-topic={sessionKey} data-thread-source={sourceMessageId} />,
}));
vi.mock('./views/ArtifactListView', () => ({ ArtifactListView: () => <div data-artifact-list /> }));
vi.mock('./views/ArtifactDetailView', () => ({ ArtifactDetailView: () => null }));
vi.mock('./views/ToolDetailView', () => ({ ToolDetailView: () => null }));
vi.mock('./views/TopicCommentsView', () => ({ TopicCommentsView: () => null }));
vi.mock('./views/WorkingFilesView', () => ({ WorkingFilesView: () => <div data-obsolete-files /> }));
vi.mock('./views/WorkingProgressView', () => ({ WorkingProgressView: () => <div data-obsolete-progress /> }));
vi.mock('./views/AgentOverviewView', () => ({ AgentOverviewView: () => <div data-obsolete-overview /> }));
vi.mock('./views/TurnDetailsView', () => ({ TurnDetailsView: () => null }));
vi.mock('./views/DelegatedExecutionView', () => ({ DelegatedExecutionView: () => null }));

describe('Agent Portal view admission', () => {
  beforeEach(() => {
    fixture.portal.expanded = true;
    fixture.portal.activeView = { type: 'thread', sessionKey: 'current-topic', sourceMessageId: 'source-answer' };
    fixture.chat.currentSessionKey = 'current-topic';
    fixture.chat.messages = [{ id: 'source-answer' }];
  });

  it.each([false, true])('opens the original Thread in the Agent host (overlay=%s)', (overlay) => {
    const html = renderToStaticMarkup(<PortalPanel artifactsOnly overlay={overlay} />);
    expect(html).toContain('data-pt-agent-portal-view="thread"');
    expect(html).toContain('data-thread-topic="current-topic"');
    expect(html).toContain('data-thread-source="source-answer"');
  });

  it('rejects a Thread after switching Topic or losing its source message', () => {
    fixture.chat.currentSessionKey = 'other-topic';
    expect(renderToStaticMarkup(<PortalPanel artifactsOnly />)).toBe('');
    fixture.chat.currentSessionKey = 'current-topic';
    fixture.chat.messages = [];
    expect(renderToStaticMarkup(<PortalPanel artifactsOnly />)).toBe('');
  });

  it.each<PortalView>([
    { type: 'workingFiles', sessionKey: 'current-topic' },
    { type: 'workingProgress' },
    { type: 'agentOverview', agentId: 'current-agent' },
  ])('keeps $type in its existing Workbench owner', (view) => {
    fixture.portal.activeView = view;
    expect(renderToStaticMarkup(<PortalPanel artifactsOnly />)).toBe('');
  });

  it('keeps artifact inspection and collapse working', () => {
    fixture.portal.activeView = { type: 'artifacts' };
    expect(renderToStaticMarkup(<PortalPanel artifactsOnly />)).toContain('data-artifact-list');
    fixture.portal.expanded = false;
    expect(renderToStaticMarkup(<PortalPanel artifactsOnly />)).toBe('');
  });
});
