// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import type { ToolCallInfo } from '../../store/chat';
import { AgentQuestionDraftOwner } from '../../storage/desktopAgentQuestionDrafts';
import { toolRuntime } from '../../runtimes/toolRuntime';
import { ClarificationQuestion } from './ClarificationQuestion';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../services/desktop_api', () => ({ api: {} }));
vi.mock('../../store/session', () => ({
  useSessionStore: (select: (state: object) => unknown) => select({
    currentUser: { actorPtid: 'actor' }, stationPeerId: 'station', sessionEpoch: 1,
  }),
}));
vi.mock('../../store/chat', () => ({
  useChatStore: (select: (state: object) => unknown) => select({ currentSessionKey: 'topic' }),
}));
vi.mock('../../store/browserSessions', () => ({ useBrowserSessionsStore: vi.fn() }));
vi.mock('../../store/workbenchTabs', () => ({ useWorkbenchTabsStore: vi.fn() }));

const question = {
  id: 'question', name: 'ask_user',
  args: JSON.stringify({ prompt: 'Choose a destination.', choices: ['First', 'Second'] }),
  decisionRevision: 0,
};
const identity = {
  actor: 'actor', station: 'station', epoch: 1, topic: 'topic',
  toolCall: question.id, revision: 0, payloadHash: question.args,
};
const draft = { answer: 'Own unfinished destination', other: true };

describe('clarification recovery before Station wait hydration', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    localStorage.clear();
    toolRuntime.reset();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    toolRuntime.questionDrafts.save(identity, draft);
    await vi.waitFor(() => expect(localStorage.length).toBe(1));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    toolRuntime.reset();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  async function render(status: ToolCallInfo['status']) {
    await act(async () => root.render(
      <UIProvider><ClarificationQuestion tool={{ ...question, status }} /></UIProvider>,
    ));
  }

  it.each(['pending', 'queued', undefined] as const)(
    'preserves durable intent while the restored tool has status %s',
    async status => {
      await render(status);
      expect(await new AgentQuestionDraftOwner().load(identity)).toEqual(draft);
      await render('approval_required');
      expect(host.querySelector<HTMLTextAreaElement>('[data-pt-agent-clarification-input]')?.value)
        .toBe(draft.answer);
      expect(host.querySelector<HTMLButtonElement>('[data-pt-agent-clarification-submit]')?.disabled)
        .toBe(false);
    },
  );

  it('clears only the settled question and keeps another waiting answer', async () => {
    const sibling = { ...identity, toolCall: 'sibling' };
    toolRuntime.questionDrafts.save(sibling, draft);
    await vi.waitFor(() => expect(localStorage.length).toBe(2));
    await render('approval_required');
    await render('expired');
    expect(await new AgentQuestionDraftOwner().load(identity)).toBeNull();
    expect(await new AgentQuestionDraftOwner().load(sibling)).toEqual(draft);
  });
});
