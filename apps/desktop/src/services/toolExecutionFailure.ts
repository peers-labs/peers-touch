import { fromJson, type JsonValue } from '@bufbuild/protobuf';
import { ToolExecutionFailureSchema, type ToolExecutionFailure } from '../gen/proto/domain/agent/agent_pb';

/** Read the original qualified native failure; components do not invent one. */
export function readToolExecutionFailure(
  result: string | undefined,
  toolName: string,
  toolCallId: string,
): ToolExecutionFailure | undefined {
  if (!result) return undefined;
  try {
    const envelope: unknown = JSON.parse(result);
    if (!envelope || typeof envelope !== 'object') return undefined;
    const fields = envelope as Record<string, unknown>;
    if (fields.ok !== false || fields.toolName !== toolName || fields.callId !== toolCallId
        || !fields.failure || typeof fields.failure !== 'object') return undefined;
    const failure = fromJson(ToolExecutionFailureSchema, fields.failure as JsonValue);
    if (!failure.code.startsWith('CLIENT_CAPABILITY_') || !failure.message
        || [...failure.message].length > 2_000 || [...failure.recoveryHint].length > 2_000) {
      return undefined;
    }
    return failure;
  } catch {
    return undefined;
  }
}
