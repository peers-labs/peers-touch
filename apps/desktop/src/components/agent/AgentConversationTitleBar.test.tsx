// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';

const mocks = vi.hoisted(() => ({
  renameTopic: vi.fn(async () => undefined),
  pinTopic: vi.fn(async () => undefined),
}));

vi.mock('../../store/chat', async () => {
  const { create } = await import('zustand');
  return {
    useChatStore: create(() => ({
      currentSessionKey: 'topic-1',
      sessions: [{ key: 'topic-1', title: '会话标题' }],
    })),
  };
});
vi.mock('../../store/agent', async () => {
  const { create } = await import('zustand');
  return {
    useAgentStore: create(() => ({
      selectedAgent: 'agent-1',
      agents: [{ id: 'agent-1', name: 'agent-1', title: 'Agent One' }],
    })),
  };
});
vi.mock('../../store/agentTopics', async () => {
  const { create } = await import('zustand');
  return {
    useAgentTopicStore: create(() => ({
      topicsByAgentId: {
        'agent-1': [{
          key: 'topic-1', id: 'topic-1', title: '分析小派与Assistant的实现差距-launch', pinned: false,
        }],
      },
      renameTopic: mocks.renameTopic,
      pinTopic: mocks.pinTopic,
    })),
  };
});
vi.mock('../../i18n', () => ({ resolveI18nValue: (value: string) => value }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../shell/WindowDragRegion', () => ({
  WindowDragRegion: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { AgentConversationTitleBar } from './AgentConversationTitleBar';
import { useAgentTopicStore } from '../../store/agentTopics';
import { useChatStore } from '../../store/chat';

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

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function renderBar() {
  return act(async () => {
    root.render(
      <UIProvider>
        <AgentConversationTitleBar leftInset={8} rightInset={72} />
      </UIProvider>,
    );
  });
}

async function openMenu() {
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[data-pt-agent-topic-menu]')!.click();
  });
  await act(async () => {
    // Overlay mounts in a layout effect; flush before querying.
    await Promise.resolve();
  });
}

function menuAction(action: 'rename' | 'pin') {
  return host.querySelector<HTMLButtonElement>(`[data-pt-topic-menu-action="${action}"]`)?.closest('button') ?? null;
}

describe('AgentConversationTitleBar', () => {
  it('renders the 20-code-point fade title and the kebab trigger', async () => {
    await renderBar();
    const title = host.querySelector<HTMLElement>('.pt-agent-titlebar__title')!;
    expect(title).not.toBeNull();
    expect(Array.from(title.textContent ?? '')).toHaveLength(20);
    expect(title.getAttribute('data-overflow')).toBe('true');
    expect(title.getAttribute('title')).toBe('分析小派与Assistant的实现差距-launch');
    expect(host.querySelector('[data-pt-agent-topic-menu]')).not.toBeNull();
  });

  it('commits inline rename to the same topic key the sidebar uses', async () => {
    await renderBar();
    await openMenu();
    await act(async () => {
      menuAction('rename')!.click();
    });
    const input = host.querySelector<HTMLInputElement>('[data-pt-agent-title-rename-input]')!;
    expect(input).not.toBeNull();
    expect(input.value).toBe('分析小派与Assistant的实现差距-launch');

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, '新的话题名称');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(mocks.renameTopic).toHaveBeenCalledWith('topic-1', '新的话题名称');
  });

  it('pins and unpins through the real topic store with state-driven labels', async () => {
    await renderBar();
    await openMenu();
    await act(async () => {
      menuAction('pin')!.click();
    });
    expect(mocks.pinTopic).toHaveBeenCalledWith('topic-1', true);

    await act(async () => {
      useAgentTopicStore.setState({
        topicsByAgentId: {
          'agent-1': [{
            key: 'topic-1', id: 'topic-1', title: '分析小派与Assistant的实现差距-launch', pinned: true,
            titleState: 'manual', agent_name: 'agent-1', message_count: 0,
            created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
          }],
        },
      });
    });
    await openMenu();
    const pinItem = menuAction('pin')!;
    expect(pinItem.textContent).toContain('agent.sidebar.menu.unpin');
    expect(host.querySelector('.pt-agent-titlebar__pin')).not.toBeNull();

    await act(async () => {
      pinItem.click();
    });
    expect(mocks.pinTopic).toHaveBeenLastCalledWith('topic-1', false);
  });

  it('disables rename and pin when the session is not backed by an agent topic', async () => {
    await act(async () => {
      useAgentTopicStore.setState({ topicsByAgentId: {} });
      useChatStore.setState({ currentSessionKey: 'social-session' });
      root.render(
        <UIProvider>
          <AgentConversationTitleBar leftInset={8} rightInset={72} />
        </UIProvider>,
      );
    });
    await openMenu();
    const renameItem = menuAction('rename')!;
    const pinItem = menuAction('pin')!;
    expect(renameItem.getAttribute('aria-disabled')).toBe('true');
    expect(pinItem.getAttribute('aria-disabled')).toBe('true');

    await act(async () => {
      renameItem.click();
    });
    expect(host.querySelector('[data-pt-agent-title-rename-input]')).toBeNull();
  });
});
