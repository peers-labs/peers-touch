// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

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

it('gives the real library search button a name independently of its tooltip', () => {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<ChatPage />);
  const header = host.querySelector('[data-pt-agent-conversation-header]')!;
  const buttons = header.querySelectorAll('[role="button"]');
  expect(buttons).toHaveLength(1);
  expect(buttons[0].getAttribute('aria-label')).toBe('agent.chat.search.open');
  expect(buttons[0].getAttribute('tabindex')).toBe('0');
  expect(header.querySelector('input')).toBeNull();
  expect(header.querySelector('strong')?.textContent).toBe('Current topic');
});
