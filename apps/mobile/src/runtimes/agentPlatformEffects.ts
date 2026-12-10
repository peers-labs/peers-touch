import { fromJsonString } from '@bufbuild/protobuf';
import type { TurnReadingRecord } from '@peers-touch/client-chat-core';
import { publicPostReferenceParts } from '@peers-touch/client-social-feed';

import type { TurnStreamEvent } from '../gen/proto/domain/agent/turn_stream_pb';
import { ActorKind, ProfileUpdateOutcome, UpdateProfileResponseSchema } from '../gen/proto/domain/actor/actor_pb';
import {
  NotificationCategory, NotificationPreferencesUpdateOutcome, UpdateNotificationPreferencesResponseSchema,
} from '../gen/proto/domain/notification/notification_pb';

/** A verified receipt invalidates an original projection. Its body is never
 * written into the settings store, and prose cannot become an invalidation. */
export interface AgentPlatformReceiptHint {
  readonly key: string;
  readonly domain: 'notification' | 'profile' | 'moments';
}

export function agentPlatformReceiptHints(
  reading: TurnReadingRecord, events: readonly TurnStreamEvent[], actorPTID: string,
): AgentPlatformReceiptHint[] {
  if (reading.phase !== 'ready') return [];
  return reading.rows.flatMap<AgentPlatformReceiptHint>(row => {
    if (row.kind !== 'tool_result' || !['notification_preferences_update', 'personal_profile_update',
      'local_social_public_publish', 'local_social_public_status'].includes(row.toolName ?? '')) return [];
    const result = events.find(event => event.sequence === BigInt(row.sequence)
      && event.attemptId === reading.attemptId && event.sourceEventType === row.kind
      && event.sourcePayload?.toolCallId === row.callId && event.sourcePayload?.toolName === row.toolName);
    const bound = row.toolName === 'personal_profile_update' ? 262_144 : 16_384;
    if (result?.payload.case !== 'toolResult' || result.payload.value.result.length > bound) return [];
    const call = reading.rows.find(item => item.kind === 'tool_call' && item.callId === row.callId
      && item.toolName === row.toolName && item.sequence < row.sequence && events.some(event =>
        event.sequence === BigInt(item.sequence) && event.sourceEventType === 'tool_call'
        && event.conversationId === result.conversationId && event.turnId === result.turnId
        && event.attemptId === result.attemptId && event.sourcePayload?.toolCallId === row.callId
        && event.sourcePayload?.toolName === row.toolName && event.payload.case === 'toolCall'));
    if (!call) return [];
    try {
      const key = JSON.stringify([result.conversationId, result.turnId, result.attemptId, row.callId, row.sequence]);
      if (row.toolName === 'local_social_public_publish' || row.toolName === 'local_social_public_status') {
        const receipt = JSON.parse(result.payload.value.result) as Record<string, unknown>;
        const output = receipt.output as Record<string, unknown> | undefined;
        if (receipt.ok !== true || receipt.toolName !== row.toolName || receipt.callId !== row.callId
          || !output || output.actor_ptid !== actorPTID || output.visibility !== 'public'
          || !['COMMITTED', 'PENDING_SUBMISSION'].includes(String(output.state))
          || typeof output.command_id !== 'string' || !output.command_id || output.command_id.length > 128
          || typeof output.sequence !== 'string' || !/^[1-9][0-9]{0,19}$/.test(output.sequence)
          || BigInt(output.sequence) > (1n << 64n) - 1n
          || typeof output.public_post_ref !== 'string'
          || publicPostReferenceParts(output.public_post_ref)?.objectId !== output.post_id) return [];
        return [{ key, domain: 'moments' as const }];
      }
      if (row.toolName === 'personal_profile_update') {
        const receipt = fromJsonString(UpdateProfileResponseSchema, result.payload.value.result);
        if (!receipt.profile || receipt.profile.ref?.ptid !== actorPTID
          || receipt.profile.ref.kind !== ActorKind.PERSON || receipt.profile.profileRevision === 0n
          || ![ProfileUpdateOutcome.APPLIED, ProfileUpdateOutcome.UNCHANGED, ProfileUpdateOutcome.CONFLICT]
            .includes(receipt.outcome)) return [];
        return [{ key, domain: 'profile' as const }];
      }
      const receipt = fromJsonString(UpdateNotificationPreferencesResponseSchema, result.payload.value.result);
      const snapshot = receipt.snapshot;
      const categories = new Set(snapshot?.preferences.map(item => item.category));
      if (!snapshot || snapshot.notificationPreferencesRevision === 0n || snapshot.preferences.length !== 4
        || categories.size !== 4 || snapshot.preferences.some(item => item.actorPtid !== actorPTID
          || item.category < NotificationCategory.SOCIAL || item.category > NotificationCategory.TASK)
        || ![NotificationPreferencesUpdateOutcome.APPLIED, NotificationPreferencesUpdateOutcome.UNCHANGED,
          NotificationPreferencesUpdateOutcome.CONFLICT].includes(receipt.outcome)) return [];
      return [{ key, domain: 'notification' as const }];
    } catch { return []; }
  });
}
