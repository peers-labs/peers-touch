import { fromJsonString } from '@bufbuild/protobuf';
import {
  ClientCapabilityExecutionStateSchema,
  type ClientCapabilityExecutionState,
} from '../gen/proto/domain/agent/agent_pb';

/** Decode the original event payload, retaining uint64 precision in the UI. */
export function readToolExecutionProgress(
  source: string | undefined,
  toolCallId: string,
): ClientCapabilityExecutionState | undefined {
  if (!source) return undefined;
  try {
    const progress = fromJsonString(ClientCapabilityExecutionStateSchema, source);
    if (progress.toolCallId !== toolCallId || !progress.requestId || !progress.payloadHash
      || progress.fencingToken === 0n || progress.dispatchSequence === 0n) return undefined;
    return progress;
  } catch {
    return undefined;
  }
}
