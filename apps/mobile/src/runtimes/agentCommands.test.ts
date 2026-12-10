import { create, toBinary } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';

import type { MobileAuthSession } from '../features/auth/authSession';
import {
  AgentCommandLookupState, AgentCommandSchema, LookupAgentCommandResponseSchema,
} from '../gen/proto/domain/agent/agent_command_pb';
import { MobileDurableCommandEnvelopeV2Schema, MobileDurableCommandState } from '../gen/proto/domain/mobile/reliability_pb';
import { createAgentCommands, type AgentCommandPort } from './agentCommands';
import type { CommandProjection, ReliabilityCheckpointProjection } from './commandRuntime';

const session: MobileAuthSession = {
  stationPeerId: 'station-a', stationUrl: 'https://station.example', sessionId: 'session-a',
  deviceId: 'device-a', lifecycleGeneration: 1, authenticatedAt: 1, actorRef: { ptid: 'ptid:alice' },
};
const command = create(AgentCommandSchema, {
  commandId: 'send-original', request: { case: 'submit', value: {
    conversationId: 'c1', agentId: 'a1', clientIdempotencyKey: 'send-original', userInput: '原请求',
  } },
});
const lookup = create(LookupAgentCommandResponseSchema, {
  commandId: command.commandId, command, commandPayloadSha256: new Uint8Array(32),
  state: AgentCommandLookupState.COMMITTED, receipt: { case: 'submit', value: { turnId: 't1' } },
});

function harness() {
  let checkpoints: ReliabilityCheckpointProjection[] = [{
    commandId: command.commandId, payloadCase: 'agent', payloadSha256: [...lookup.commandPayloadSha256],
    authoritativeLookupBytes: [...toBinary(LookupAgentCommandResponseSchema, lookup)], createdAtMs: 1,
  }];
  let commands: CommandProjection[] = [];
  const port: AgentCommandPort = {
    submit: vi.fn(async () => []), reconcile: vi.fn(async () => []),
    list: vi.fn(async () => ({ commands, checkpoints })),
    acknowledge: vi.fn(async checkpoint => { checkpoints = checkpoints.filter(item => item !== checkpoint); }),
    acknowledgeFailure: vi.fn(async failure => { commands = commands.filter(item => item !== failure); }),
  };
  const apply = vi.fn(async () => undefined), reject = vi.fn(async () => undefined);
  return {
    owner: createAgentCommands(session, apply, reject, port), port, apply, reject,
    setCheckpoints: (next: typeof checkpoints) => { checkpoints = next; },
    setCommands: (next: typeof commands) => { commands = next; },
  };
}

describe('Agent original-ledger checkpoint consumer', () => {
  it('applies the original receipt before acknowledging and never consumes Social', async () => {
    const { owner, port, apply, setCheckpoints } = harness();
    const social: ReliabilityCheckpointProjection = {
      commandId: 'friend-original', payloadCase: 'friendRequest', payloadSha256: [],
      authoritativeLookupBytes: [], createdAtMs: 1,
    };
    setCheckpoints([{
      commandId: command.commandId, payloadCase: 'agent', payloadSha256: [...lookup.commandPayloadSha256],
      authoritativeLookupBytes: [...toBinary(LookupAgentCommandResponseSchema, lookup)], createdAtMs: 1,
    }, social]);
    await expect(owner.submit(command)).resolves.toEqual(lookup);
    expect(apply).toHaveBeenCalledOnce();
    expect(port.acknowledge).toHaveBeenCalledOnce();
    expect(vi.mocked(apply).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(port.acknowledge).mock.invocationCallOrder[0]!);
    expect(vi.mocked(port.acknowledge).mock.calls[0]![0].commandId).toBe(command.commandId);
  });

  it('retries projection after a failed durable draft write without submitting again', async () => {
    const { owner, port, apply } = harness();
    apply.mockRejectedValueOnce(new Error('draft store unavailable'));
    await expect(owner.submit(command)).rejects.toThrow('draft store unavailable');
    expect(port.acknowledge).not.toHaveBeenCalled();
    await owner.reconcile();
    expect(port.submit).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenCalledTimes(2);
    expect(port.acknowledge).toHaveBeenCalledOnce();
  });

  it('serializes foreground and recovery so only one consumer removes the receipt', async () => {
    const { owner, port, apply } = harness();
    const sending = owner.submit(command);
    const recovery = owner.reconcile();
    await sending; await recovery;
    expect(apply).toHaveBeenCalledOnce();
    expect(port.acknowledge).toHaveBeenCalledOnce();
  });

  it('fences a late receipt before projection or acknowledgement in another scope', async () => {
    const { owner, port, apply } = harness();
    let release!: () => void;
    vi.mocked(port.submit).mockImplementation(() => new Promise(resolve => { release = () => resolve([]); }));
    const pending = owner.submit(command);
    await vi.waitFor(() => expect(port.submit).toHaveBeenCalledOnce());
    owner.fence(); release();
    await expect(pending).rejects.toThrow('scopeSuperseded');
    expect(apply).not.toHaveBeenCalled();
    expect(port.acknowledge).not.toHaveBeenCalled();
  });

  it('refuses a checkpoint hash mismatch without clearing the submitted draft', async () => {
    const { owner, port, apply, setCheckpoints } = harness();
    setCheckpoints([{
      commandId: command.commandId, payloadCase: 'agent', payloadSha256: Array(32).fill(1),
      authoritativeLookupBytes: [...toBinary(LookupAgentCommandResponseSchema, lookup)], createdAtMs: 1,
    }]);
    await expect(owner.reconcile()).rejects.toThrow('invalidCommandCheckpoint');
    expect(apply).not.toHaveBeenCalled();
    expect(port.acknowledge).not.toHaveBeenCalled();
  });

  it('retains unknown tracking and closes admission without allocating another command', async () => {
    const { owner, port, setCheckpoints, setCommands } = harness();
    setCheckpoints([]);
    setCommands([projection(MobileDurableCommandState.UNRESOLVED)]);
    await expect(owner.reconcile()).rejects.toThrow('submissionOutcomeUnknown');
    expect(port.submit).not.toHaveBeenCalled();
    expect(port.acknowledgeFailure).not.toHaveBeenCalled();
  });

  it('retains authored content before acknowledging an authoritative terminal rejection', async () => {
    const { owner, port, reject, setCheckpoints, setCommands } = harness();
    setCheckpoints([]);
    setCommands([projection(MobileDurableCommandState.FAILED_TERMINAL)]);
    await expect(owner.submit(command)).rejects.toThrow('commandRejected');
    expect(reject).toHaveBeenCalledWith(command);
    expect(port.acknowledgeFailure).toHaveBeenCalledOnce();
    expect(reject.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(port.acknowledgeFailure).mock.invocationCallOrder[0]!);
  });
});

function projection(state: MobileDurableCommandState): CommandProjection {
  return {
    commandId: command.commandId, orderingKey: 'agent:c1', state: 'unknown-outcome',
    attemptCount: 1, typedLastError: 0, createdAtMs: 1, updatedAtMs: 1, nextAttemptAtMs: null,
    envelope: create(MobileDurableCommandEnvelopeV2Schema, {
      commandId: command.commandId, stationPeerId: session.stationPeerId, actorPtid: session.actorRef.ptid,
      state, payloadSha256: new Uint8Array(32), payload: { case: 'agent', value: command },
    }),
  };
}
