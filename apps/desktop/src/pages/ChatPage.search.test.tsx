// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';

const chat = {
  messages: [],
  sessions: [{ key: 'topic', title: 'Current topic' }],
  currentSessionKey: 'topic',
};
const agent = { agents: [{ name: 'agent' }], selectedAgent: 'agent' };
vi.mock('../store/chat', () => ({
  useChatStore: (select: (state: typeof chat) => unknown) => select(chat),
  extractMessageArtifacts: () => [],
}));
vi.mock('../store/agent', () => ({
  useAgentStore: (select: (state: typeof agent) => unknown) => select(agent),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../i18n', () => ({ resolveI18nValue: (value: string) => value }));
vi.mock('../components/ChatInput', () => ({ ChatInput: () => null }));
vi.mock('../components/MessageList', () => ({ MessageList: () => null }));
vi.mock('../components/chat/TurnQueueTray', () => ({ TurnQueueTray: () => null }));
vi.mock('../components/agent/workbench/DocumentArtifactPanel', () => ({
  DocumentArtifactPanel: () => null,
}));

import { ChatPage } from './ChatPage';

it('keeps search as the third rail tile after the reserved share and panel tiles', () => {
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }));
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<UIProvider><ChatPage /></UIProvider>);
  const rail = host.querySelector('[data-pt-workbench-rail]')!;
  const buttons = rail.querySelectorAll('button');
  // Two top cluster tiles + search + six workbench tools.
  expect(buttons).toHaveLength(9);
  expect(buttons[0].getAttribute('data-pt-workbench-rail-item')).toBe('share');
  expect(buttons[0].getAttribute('aria-disabled')).toBe('true');
  expect(buttons[1].getAttribute('data-pt-workbench-rail-item')).toBe('panel-open');
  expect(buttons[2].getAttribute('aria-label')).toBe('agent.chat.search.open');
  expect(buttons[2].getAttribute('data-pt-workbench-rail-item')).toBe('search');
  expect(rail.querySelector('input')).toBeNull();
  // The legacy header attribute stays absent; the new compact title bar owns
  // the topic title projection.
  expect(host.querySelector('[data-pt-agent-conversation-header]')).toBeNull();
  const titleBar = host.querySelector('[data-pt-agent-conversation-titlebar]');
  expect(titleBar).not.toBeNull();
  expect(titleBar?.textContent).toContain('Current topic');
  expect(host.querySelector('[data-pt-agent-topic-menu]')).not.toBeNull();
  vi.unstubAllGlobals();
});
