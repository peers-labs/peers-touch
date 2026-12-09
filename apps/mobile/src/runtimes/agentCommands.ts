import { equals, fromBinary, toBinary } from '@bufbuild/protobuf';
import { invoke } from '@tauri-apps/api/core';

import type { MobileAuthSession } from '../features/auth/authSession';
import {
  AgentCommandLookupState, AgentCommandSchema, LookupAgentCommandResponseSchema,
  type AgentCommand, type LookupAgentCommandResponse,
} from '../gen/proto/domain/agent/agent_command_pb';
import { MobileDurableCommandState } from '../gen/proto/domain/mobile/reliability_pb';
import {
  acknowledgeReliabilityProjection, acknowledgeTerminalReliabilityFailure,
  listReliabilityCommands, listReliabilityProjectionCheckpoints, readReliabilityRuntimeStatus,
  type CommandProjection, type ReliabilityCheckpointProjection,
} from './commandRuntime';

export interface AgentCommandPort {
  submit(command: AgentCommand): Promise<readonly (readonly number[])[]>;
  reconcile(): Promise<readonly (readonly number[])[]>;
  list(): Promise<{ commands: CommandProjection[]; checkpoints: ReliabilityCheckpointProjection[] }>;
  acknowledge(checkpoint: ReliabilityCheckpointProjection): Promise<void>;
  acknowledgeFailure(command: CommandProjection): Promise<void>;
}

export class AgentCommandRejectedError extends Error {
  constructor() { super('mobile.agent.commandRejected'); }
}

/** One consumer for the Agent family in the original native command ledger. */
export function createAgentCommands(
  session: MobileAuthSession,
  apply: (lookup: LookupAgentCommandResponse) => Promise<void>,
  reject: (command: AgentCommand) => Promise<void>,
  port: AgentCommandPort = createNativeAgentCommandPort(session),
) {
  let epoch = 0;
  let operations: Promise<void> = Promise.resolve();
  const receipts = new Map<string, LookupAgentCommandResponse>();
  const rejected = new Set<string>();
  const assertCurrent = (revision: number) => {
    if (revision !== epoch) throw new Error('mobile.agent.scopeSuperseded');
  };
  function serialized<T>(work: (revision: number) => Promise<T>): Promise<T> {
    const revision = epoch;
    const operation = operations.then(async () => {
      assertCurrent(revision);
      return work(revision);
    });
    operations = operation.then(() => undefined, () => undefined);
    return operation;
  }
  async function consume(bytes: readonly (readonly number[])[], revision: number): Promise<void> {
    const { commands, checkpoints } = await port.list();
    assertCurrent(revision);
    for (const checkpoint of checkpoints.filter(item => item.payloadCase === 'agent')) {
      const lookup = fromBinary(LookupAgentCommandResponseSchema, Uint8Array.from(checkpoint.authoritativeLookupBytes));
      if (!lookup.command || lookup.commandId !== checkpoint.commandId ||
        lookup.command.commandId !== checkpoint.commandId ||
        lookup.state !== AgentCommandLookupState.COMMITTED || lookup.receipt.case === undefined ||
        lookup.commandPayloadSha256.length !== 32 ||
        !sameBytes(lookup.commandPayloadSha256, checkpoint.payloadSha256)) {
        throw new Error('mobile.agent.invalidCommandCheckpoint');
      }
      await apply(lookup);
      assertCurrent(revision);
      await port.acknowledge(checkpoint);
      assertCurrent(revision);
      receipts.set(lookup.commandId, lookup);
    }
    for (const command of commands.filter(item => item.envelope.payload.case === 'agent')) {
      const original = command.envelope.payload.value as AgentCommand;
      if (command.envelope.state === MobileDurableCommandState.FAILED_TERMINAL) {
        await reject(original);
        assertCurrent(revision);
        await port.acknowledgeFailure(command);
        assertCurrent(revision);
        rejected.add(command.commandId);
      } else if (command.envelope.state === MobileDurableCommandState.ACCEPTED_PENDING) {
        const lookup = bytes.map(item => fromBinary(LookupAgentCommandResponseSchema, Uint8Array.from(item)))
          .find(item => item.commandId === command.commandId && item.command &&
            equals(AgentCommandSchema, item.command, original) &&
            sameBytes(item.commandPayloadSha256, command.envelope.payloadSha256) &&
            item.state === AgentCommandLookupState.ACCEPTED_PENDING && item.receipt.case === 'control');
        if (lookup) {
          await apply(lookup);
          assertCurrent(revision);
          receipts.set(command.commandId, lookup);
        }
      }
    }
  }
  return {
    submit(command: AgentCommand): Promise<LookupAgentCommandResponse> {
      return serialized(async revision => {
        const bytes = await port.submit(command);
        assertCurrent(revision);
        await consume(bytes, revision);
        if (rejected.has(command.commandId)) throw new AgentCommandRejectedError();
        const receipt = receipts.get(command.commandId);
        if (!receipt?.command || !equals(AgentCommandSchema, receipt.command, command)) {
          throw new Error('mobile.agent.submissionOutcomeUnknown');
        }
        return receipt;
      });
    },
    reconcile(): Promise<void> {
      return serialized(async revision => {
        const bytes = await port.reconcile();
        assertCurrent(revision);
        await consume(bytes, revision);
        const { commands } = await port.list();
        assertCurrent(revision);
        if (commands.some(item => item.envelope.payload.case === 'agent' && [
          MobileDurableCommandState.UNKNOWN_OUTCOME, MobileDurableCommandState.RECONCILING,
          MobileDurableCommandState.UNRESOLVED, MobileDurableCommandState.RETRY_WAIT,
        ].includes(item.envelope.state))) {
          throw new Error('mobile.agent.submissionOutcomeUnknown');
        }
      });
    },
    fence() { epoch += 1; receipts.clear(); rejected.clear(); },
  };
}

function sameBytes(left: ArrayLike<number>, right: ArrayLike<number>): boolean {
  return left.length === right.length && Array.from(left).every((value, index) => value === right[index]);
}

function createNativeAgentCommandPort(session: MobileAuthSession): AgentCommandPort {
  const scope = { stationPeerId: session.stationPeerId, actorPtid: session.actorRef.ptid, sessionId: session.sessionId };
  return {
    submit: command => invoke('agent_command_submit', {
      input: { ...scope, commandBytes: Array.from(toBinary(AgentCommandSchema, command)) },
    }),
    reconcile: () => invoke('agent_command_reconcile', { input: scope }),
    async list() {
      const status = await readReliabilityRuntimeStatus();
      if (!status.active || status.stationPeerId !== scope.stationPeerId || status.actorPtid !== scope.actorPtid) {
        throw new Error('mobile.agent.scopeSuperseded');
      }
      const [commands, checkpoints] = await Promise.all([
        listReliabilityCommands(scope.stationPeerId, scope.actorPtid, status.runtimeGeneration),
        listReliabilityProjectionCheckpoints(scope.stationPeerId, scope.actorPtid, status.runtimeGeneration),
      ]);
      return { commands, checkpoints };
    },
    acknowledge: checkpoint => acknowledgeReliabilityProjection(
      scope.stationPeerId, scope.actorPtid, checkpoint.commandId, checkpoint.payloadSha256,
    ),
    acknowledgeFailure: command => acknowledgeTerminalReliabilityFailure(
      scope.stationPeerId, scope.actorPtid, command.commandId,
    ),
  };
}
