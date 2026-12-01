import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentQuestionDraftOwner, type AgentQuestionDraftIdentity } from './desktopAgentQuestionDrafts';

const storage = vi.hoisted(() => new Map<string, unknown>());
const reads = vi.hoisted(() => ({ pending: null as Promise<unknown> | null }));
vi.mock('./desktopClientStorage', () => ({
  createDesktopClientStorageRuntime: (scope: { ptid: string; stationPeerId: string }) => ({
    repositories: { agentComposerDrafts: {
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
