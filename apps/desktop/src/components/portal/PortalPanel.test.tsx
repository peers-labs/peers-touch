// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UIProvider } from '@peers-touch/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PortalView } from '../../store/portal';
import { PortalPanel } from './PortalPanel';

const fixture = vi.hoisted(() => ({
  portal: {
    expanded: true,
    activeView: null as PortalView | null,
    close: vi.fn(),
    collapse: vi.fn(),
  },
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
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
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

if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

async function renderPanel(props: { artifactsOnly?: boolean; overlay?: boolean } = {}) {
  await act(async () => {
    root.render(<UIProvider><PortalPanel {...props} /></UIProvider>);
  });
}

describe('Agent Portal view admission', () => {
  beforeEach(() => {
    fixture.portal.expanded = true;
    fixture.portal.activeView = { type: 'thread', sessionKey: 'current-topic', sourceMessageId: 'source-answer' };
    fixture.chat.currentSessionKey = 'current-topic';
    fixture.chat.messages = [{ id: 'source-answer' }];
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it.each([false, true])('opens the original Thread in the Agent host (overlay=%s)', async (overlay) => {
    await renderPanel({ artifactsOnly: true, overlay });
    expect(document.querySelector('[data-pt-agent-portal-view="thread"]')).not.toBeNull();
    expect(document.querySelector('[data-thread-topic="current-topic"]')).not.toBeNull();
    expect(document.querySelector('[data-thread-source="source-answer"]')).not.toBeNull();
  });

  it('rejects a Thread after switching Topic or losing its source message', async () => {
    fixture.chat.currentSessionKey = 'other-topic';
    await renderPanel({ artifactsOnly: true });
    expect(host.querySelector('[data-pt-agent-portal]')).toBeNull();
    fixture.chat.currentSessionKey = 'current-topic';
    fixture.chat.messages = [];
    await renderPanel({ artifactsOnly: true });
    expect(host.querySelector('[data-pt-agent-portal]')).toBeNull();
  });

  it.each<PortalView>([
    { type: 'workingFiles', sessionKey: 'current-topic' },
    { type: 'workingProgress' },
    { type: 'agentOverview', agentId: 'current-agent' },
  ])('keeps $type in its existing Workbench owner', async (view) => {
    fixture.portal.activeView = view;
    await renderPanel({ artifactsOnly: true });
    expect(host.querySelector('[data-pt-agent-portal]')).toBeNull();
  });

  it('keeps artifact inspection and collapse working', async () => {
    fixture.portal.activeView = { type: 'artifacts' };
    await renderPanel({ artifactsOnly: true });
    expect(document.querySelector('[data-artifact-list]')).not.toBeNull();
    fixture.portal.expanded = false;
    await renderPanel({ artifactsOnly: true });
    expect(host.querySelector('[data-pt-agent-portal]')).toBeNull();
    expect(document.querySelector('[data-artifact-list]')).toBeNull();
  });
});
