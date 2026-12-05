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

it('keeps accessible search first in the single rail without a duplicate title header', () => {
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }));
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<UIProvider><ChatPage /></UIProvider>);
  const rail = host.querySelector('[data-pt-workbench-rail]')!;
  const buttons = rail.querySelectorAll('button');
  expect(buttons).toHaveLength(7);
  expect(buttons[0].getAttribute('aria-label')).toBe('agent.chat.search.open');
  expect(buttons[0].getAttribute('data-pt-workbench-rail-item')).toBe('search');
  expect(rail.querySelector('input')).toBeNull();
  expect(host.querySelector('[data-pt-agent-conversation-header]')).toBeNull();
  expect(host.textContent).not.toContain('Current topic');
  vi.unstubAllGlobals();
});
