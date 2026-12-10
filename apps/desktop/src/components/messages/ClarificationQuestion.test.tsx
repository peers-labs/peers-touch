// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import type { ToolCallInfo } from '../../store/chat';
import { AgentQuestionDraftOwner } from '../../storage/desktopAgentQuestionDrafts';
import { toolRuntime } from '../../runtimes/toolRuntime';
import { ClarificationQuestion } from './ClarificationQuestion';

const browser = vi.hoisted(() => ({
  sessionsByConversation: {} as Record<string, unknown[]>,
  changeControl: vi.fn(),
  getValidatedReturn: vi.fn((): unknown => null),
}));
const workbench = vi.hoisted(() => ({ openTool: vi.fn() }));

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
vi.mock('../../store/browserSessions', () => ({
  useBrowserSessionsStore: Object.assign(
    (select: (state: typeof browser) => unknown) => select(browser),
    { getState: () => browser },
  ),
}));
vi.mock('../../store/workbenchTabs', () => ({
  useWorkbenchTabsStore: Object.assign(vi.fn(), { getState: () => workbench }),
}));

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
    browser.sessionsByConversation = {};
    browser.changeControl.mockReset();
    workbench.openTool.mockReset();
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
    vi.restoreAllMocks();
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

  it('does not submit browser_returned until the original worker confirms return', async () => {
    const tool: ToolCallInfo = {
      id: 'browser-question', name: 'ask_user', status: 'approval_required',
      args: JSON.stringify({ prompt: 'Finish on the original browser.',
        browser: { session_id: 'original-session', tab_id: 'original-tab' } }),
    };
    browser.sessionsByConversation = { topic: [{
      sessionId: 'original-session', conversationId: 'topic', status: 'active',
      live: true, lease: 'human', leaseVersion: 2,
      tabs: [{ tabId: 'original-tab', url: 'https://example.com/' }],
      // Station committed return; the local worker is still human/pending.
      handoff: { requestId: tool.id, turnId: 'turn', attemptId: 'attempt',
        tabId: 'original-tab', origin: 'https://example.com', state: 'returned' },
    }] };
    browser.changeControl.mockRejectedValue(new Error('worker return is unconfirmed'));
    const submit = vi.spyOn(toolRuntime, 'submitDecision').mockResolvedValue({
      accepted: true,
    } as Awaited<ReturnType<typeof toolRuntime.submitDecision>>);
    await act(async () => root.render(<UIProvider><ClarificationQuestion tool={tool} /></UIProvider>));
    const returning = host.querySelector<HTMLButtonElement>('[data-pt-agent-browser-control="return"]');
    expect(returning).not.toBeNull();
    await act(async () => returning!.click());
    expect(submit).not.toHaveBeenCalled();
    expect(browser.changeControl).toHaveBeenCalledWith('topic', tool.id, 'return', undefined);
    expect(host.querySelector('.sc-clarify__error')?.textContent)
      .toContain('worker return is unconfirmed');
  });

  it('retries only the original decision after a lost decision without another transfer', async () => {
    const tool: ToolCallInfo = {
      id: 'browser-retry', name: 'ask_user', status: 'approval_required',
      args: JSON.stringify({ prompt: 'Finish on the original browser.',
        browser: { session_id: 'original-session', tab_id: 'original-tab' } }),
    };
    browser.sessionsByConversation = { topic: [{
      sessionId: 'original-session', conversationId: 'topic', status: 'active',
      live: true, lease: 'human', leaseVersion: 2,
      tabs: [{ tabId: 'original-tab', url: 'https://example.com/' }],
      handoff: { requestId: tool.id, turnId: 'turn', attemptId: 'attempt',
        tabId: 'original-tab', origin: 'https://example.com', state: 'returned' },
    }] };
    browser.getValidatedReturn.mockReturnValue({
      input: {
        action: 'return', sessionId: 'original-session', conversationId: 'topic',
        requestId: tool.id, tabId: 'original-tab', expectedLeaseVersion: 2,
      },
      canonical: {
        sessionId: 'original-session', lease: 'human', leaseVersion: 3,
        handoffRequestId: tool.id, screenshotRequired: false,
      },
    });
    const submit = vi.spyOn(toolRuntime, 'submitDecision')
      .mockRejectedValueOnce(new Error('decision response lost'))
      .mockResolvedValueOnce({
        accepted: true, tool_call_id: tool.id, approval_id: 'approval-1',
        decision_id: 'decision-1', decision_revision: 1,
      } as Awaited<ReturnType<typeof toolRuntime.submitDecision>>);
    await act(async () => root.render(<UIProvider><ClarificationQuestion tool={tool} /></UIProvider>));
    const returning = host.querySelector<HTMLButtonElement>('[data-pt-agent-browser-control="return"]');
    expect(returning).not.toBeNull();
    await act(async () => returning!.click());
    expect(submit).toHaveBeenCalledTimes(1);
    expect(browser.changeControl).not.toHaveBeenCalled();
    expect(host.querySelector('.sc-clarify__error')?.textContent).toContain('decision response lost');
    // The same validated return token drives the Retry: decision only.
    await act(async () => returning!.click());
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenLastCalledWith(tool.id, true, 'browser_returned');
    expect(browser.changeControl).not.toHaveBeenCalled();
  });
});
