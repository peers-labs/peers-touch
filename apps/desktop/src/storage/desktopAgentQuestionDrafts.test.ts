import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AgentQuestionDraftOwner,
  type AgentQuestionDraftIdentity,
  type BrowserControlOriginal,
} from './desktopAgentQuestionDrafts';
import type { BrowserControlInput } from '../services/desktop_api';

const storage = vi.hoisted(() => new Map<string, unknown>());
const reads = vi.hoisted(() => ({ pending: null as Promise<unknown> | null }));
vi.mock('./desktopClientStorage', () => ({
  createDesktopClientStorageRuntime: (scope: { ptid: string; stationPeerId: string }) => ({
    repositories: { agentComposerDrafts: {
      read: async (key: string) => {
        const value = reads.pending ?? storage.get(JSON.stringify([scope, key]));
        return value === undefined ? {} : { envelope: { value } };
      },
      readValue: async (key: string) => reads.pending ?? storage.get(JSON.stringify([scope, key])),
      write: async (key: string, value: unknown) => { storage.set(JSON.stringify([scope, key]), value); },
      remove: async (key: string) => { storage.delete(JSON.stringify([scope, key])); },
    } },
  }),
}));

const identity: AgentQuestionDraftIdentity = {
  actor: 'actor-a', station: 'station-a', epoch: 1, topic: 'topic-a',
  toolCall: 'question-a', revision: 1, payloadHash: 'request-a',
};

describe('unresolved question draft lifecycle', () => {
  beforeEach(() => { storage.clear(); reads.pending = null; });

  it('restores across remounts while isolating account, Station, Topic and request revision', async () => {
    const owner = new AgentQuestionDraftOwner();
    owner.save(identity, { answer: 'my pending answer', other: true });
    await vi.waitFor(() => expect(storage.size).toBe(1));
    const reopened = new AgentQuestionDraftOwner();
    expect(await reopened.load({ ...identity, epoch: 2 })).toEqual({ answer: 'my pending answer', other: true });
    for (const difference of [
      { actor: 'actor-b' }, { station: 'station-b' }, { topic: 'topic-b' },
      { toolCall: 'question-b' }, { revision: 2 }, { payloadHash: 'request-b' },
    ]) expect(await reopened.load({ ...identity, ...difference })).toBeNull();
  });

  it('does not overwrite typing during a delayed read or resurrect cleared state after teardown', async () => {
    let finish!: (value: unknown) => void;
    reads.pending = new Promise((resolve) => { finish = resolve; });
    const owner = new AgentQuestionDraftOwner();
    const load = owner.load(identity);
    owner.save(identity, { answer: 'new edit', other: true });
    finish({ answer: 'old saved answer', other: false });
    expect(await load).toEqual({ answer: 'new edit', other: true });
    owner.reset();
    reads.pending = Promise.resolve({ answer: 'former account', other: true });
    const late = owner.load(identity);
    owner.reset();
    expect(await late).toBeNull();
  });

  it('settles the original question after queued writes and retains unrelated questions', async () => {
    const owner = new AgentQuestionDraftOwner();
    owner.save(identity, { answer: 'submitted', other: false });
    owner.save({ ...identity, toolCall: 'sibling' }, { answer: 'retained', other: true });
    owner.settle('question-a');
    await vi.waitFor(() => expect(storage.size).toBe(1));
    expect(await new AgentQuestionDraftOwner().load(identity)).toBeNull();
    expect(await new AgentQuestionDraftOwner().load({ ...identity, toolCall: 'sibling' }))
      .toEqual({ answer: 'retained', other: true });
  });
});

describe('browser control book capacity', () => {
  beforeEach(() => { storage.clear(); reads.pending = null; });

  const original: BrowserControlOriginal = {
    sourceSessionId: 'source-session',
    sourceTabId: 'source-tab',
    turnId: 'turn-1',
    attemptId: 'attempt-1',
    origin: 'https://example.com',
    decisionOwner: 'tool_decision',
  };

  function controlInput(requestId: string): BrowserControlInput {
    return {
      sessionId: 'source-session',
      conversationId: 'topic-a',
      requestId,
      tabId: 'source-tab',
      expectedLeaseVersion: 0,
      action: 'takeover',
    };
  }

  function scopeFor(requestId: string) {
    return {
      actor: 'actor-a',
      station: 'station-a',
      device: 'device-a',
      conversationId: 'topic-a',
      requestId,
    };
  }

  it('reclaims worker-confirmed records before rejecting a new control', async () => {
    const owner = new AgentQuestionDraftOwner();
    for (let index = 0; index < 32; index += 1) {
      const requestId = `completed-${index}`;
      const input = controlInput(requestId);
      await owner.prepareControl(scopeFor(requestId), original, input);
      await owner.confirmControl(scopeFor(requestId), input, {
        input,
        canonical: {
          sessionId: 'source-session',
          lease: 'human',
          leaseVersion: 1,
          handoffRequestId: requestId,
          screenshotRequired: false,
        },
      });
    }

    const nextRequestId = 'next-control';
    const nextInput = controlInput(nextRequestId);
    await expect(
      owner.prepareControl(scopeFor(nextRequestId), original, nextInput),
    ).resolves.toBeDefined();
    expect(await owner.loadControl(scopeFor(nextRequestId))).not.toBeNull();
    expect(await owner.loadControl(scopeFor('completed-0'))).toBeNull();
  });

  it('never evicts unresolved transfers when the book is full', async () => {
    const owner = new AgentQuestionDraftOwner();
    for (let index = 0; index < 32; index += 1) {
      const requestId = `pending-${index}`;
      await owner.prepareControl(scopeFor(requestId), original, controlInput(requestId));
    }

    await expect(
      owner.prepareControl(scopeFor('blocked'), original, controlInput('blocked')),
    ).rejects.toThrow('capacity of 32');
  });
});
