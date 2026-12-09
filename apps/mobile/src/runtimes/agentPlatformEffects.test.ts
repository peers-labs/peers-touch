import { create, toJsonString } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';

import {
  NotificationCategory, NotificationPreferencesUpdateOutcome, UpdateNotificationPreferencesResponseSchema,
} from '../gen/proto/domain/notification/notification_pb';
import { ActorKind, ProfileUpdateOutcome, UpdateProfileResponseSchema } from '../gen/proto/domain/actor/actor_pb';
import { decodeAgentTurnFrame } from '../services/gateways/agentRealtime';
import { readAgentTurn } from './agentEvents';
import { agentPlatformReceiptHints } from './agentPlatformEffects';

const agentSettingsReceiptKeys = (...args: Parameters<typeof agentPlatformReceiptHints>) =>
  agentPlatformReceiptHints(...args).filter(hint => hint.domain === 'notification').map(hint => hint.key);

const actor = 'ptid:alice';
const toolName = 'notification_preferences_update';
const frame = (name: string, seq: number, body = {}, attemptId = 'attempt') =>
  decodeAgentTurnFrame(name, { conversationId: 'conversation', turnId: 'turn', attemptId, seq, ...body })!;
const resultText = (outcome = NotificationPreferencesUpdateOutcome.APPLIED, ptid = actor) =>
  toJsonString(UpdateNotificationPreferencesResponseSchema, create(UpdateNotificationPreferencesResponseSchema, {
    outcome, snapshot: { notificationPreferencesRevision: 2n,
      preferences: [NotificationCategory.SOCIAL, NotificationCategory.CHAT, NotificationCategory.SYSTEM, NotificationCategory.TASK]
        .map(category => ({ actorPtid: ptid, category, enabled: true, pushEnabled: false, soundEnabled: false })) },
  }));
function receipts(text = resultText(), attempt = 'attempt', includeCall = true, name = toolName) {
  const events = [
    ...(includeCall ? [frame('tool_call', 1, { toolName: name, toolCallId: 'call', arguments: '{}' })] : []),
    frame('tool_result', 2, { toolName: name, toolCallId: 'call', result: text }, attempt),
    frame('snapshot', 2, { firstSequence: 1, eventCount: 2, status: 'completed' }),
  ];
  return { events, reading: readAgentTurn(events, { ptid: actor }) };
}
describe('Original Agent settings receipt invalidation', () => {
  it('retains the original source identity for applied, unchanged and conflict readback', () => {
    for (const outcome of [NotificationPreferencesUpdateOutcome.APPLIED, NotificationPreferencesUpdateOutcome.UNCHANGED,
      NotificationPreferencesUpdateOutcome.CONFLICT]) {
      const { events, reading } = receipts(resultText(outcome));
      expect(agentSettingsReceiptKeys(reading, events, actor)).toEqual([
        '["conversation","turn","attempt","call",2]',
      ]);
    }
  });
  it('refuses model prose, missing snapshots, failed outcomes and foreign actors', () => {
    for (const text of ['设置已修改', '{}', '{"outcome":"NOTIFICATION_PREFERENCES_UPDATE_OUTCOME_APPLIED"}',
      resultText(NotificationPreferencesUpdateOutcome.UNSPECIFIED), resultText(NotificationPreferencesUpdateOutcome.APPLIED, 'ptid:bob')]) {
      const { events, reading } = receipts(text);
      expect(agentSettingsReceiptKeys(reading, events, actor)).toEqual([]);
    }
  });
  it('requires an admitted same-attempt call and a readable ordered record', () => {
    for (const data of [receipts(resultText(), 'other'), receipts(resultText(), 'attempt', false)]) {
      expect(agentSettingsReceiptKeys(data.reading, data.events, actor)).toEqual([]);
    }
    const { reading, events } = receipts();
    expect(agentSettingsReceiptKeys({ ...reading, phase: 'unavailable' }, events, actor)).toEqual([]);
  });
  it('refuses an oversized receipt and leaves the original envelope untouched', () => {
    const text = resultText() + ' '.repeat(16_384);
    const { events, reading } = receipts(text);
    expect(agentSettingsReceiptKeys(reading, events, actor)).toEqual([]);
    expect(events[1].payload.case === 'toolResult' && events[1].payload.value.result).toBe(text);
  });
});

describe('Original personal profile receipt invalidation', () => {
  const profileText = (outcome = ProfileUpdateOutcome.APPLIED, ptid = actor, kind = ActorKind.PERSON, revision = 2n) =>
    toJsonString(UpdateProfileResponseSchema, create(UpdateProfileResponseSchema, {
      outcome, profile: { ref: { ptid, kind }, profileRevision: revision, displayName: 'Original name' },
    }));
  it('requests a profile read for all original non-error outcomes, retaining exact source identity', () => {
    for (const outcome of [ProfileUpdateOutcome.APPLIED, ProfileUpdateOutcome.UNCHANGED, ProfileUpdateOutcome.CONFLICT]) {
      const { events, reading } = receipts(profileText(outcome), 'attempt', true, 'personal_profile_update');
      expect(agentPlatformReceiptHints(reading, events, actor)).toEqual([
        { key: '["conversation","turn","attempt","call",2]', domain: 'profile' },
      ]);
    }
  });
  it('refuses missing identity, foreign actors, bot profiles, missing revision and prose', () => {
    for (const text of ['资料已修改', '{}', '{"outcome":"PROFILE_UPDATE_OUTCOME_APPLIED"}',
      profileText(ProfileUpdateOutcome.UNSPECIFIED), profileText(ProfileUpdateOutcome.APPLIED, 'ptid:bob'),
      profileText(ProfileUpdateOutcome.APPLIED, actor, ActorKind.AGENT),
      profileText(ProfileUpdateOutcome.APPLIED, actor, ActorKind.PERSON, 0n)]) {
      const { events, reading } = receipts(text, 'attempt', true, 'personal_profile_update');
      expect(agentPlatformReceiptHints(reading, events, actor)).toEqual([]);
    }
  });
  it('rejects cross-attempt, missing-call and oversized profile readbacks', () => {
    for (const data of [receipts(profileText(), 'other', true, 'personal_profile_update'),
      receipts(profileText(), 'attempt', false, 'personal_profile_update'),
      receipts(profileText() + ' '.repeat(262_144), 'attempt', true, 'personal_profile_update')]) {
      expect(agentPlatformReceiptHints(data.reading, data.events, actor)).toEqual([]);
    }
  });
});

describe('Original signed public Social receipt invalidation', () => {
  const name = 'local_social_public_publish';
  const result = (state = 'COMMITTED') => ({
    ok: true, toolName: name, callId: 'call',
    output: { actor_ptid: actor, command_id: 'tool:original', state, visibility: 'public',
      sequence: '1', post_id: '123', public_post_ref: 'oss://station-a/post/123' },
  });
  it('asks the original moments owner to read or recover an admitted original command', () => {
    for (const state of ['COMMITTED', 'PENDING_SUBMISSION']) {
      const { events, reading } = receipts(JSON.stringify(result(state)), 'attempt', true, name);
      expect(agentPlatformReceiptHints(reading, events, actor)).toEqual([
        { key: '["conversation","turn","attempt","call",2]', domain: 'moments' },
      ]);
    }
  });
  it('refuses prose, foreign actor, mismatched call/tool/object, invalid state and absent linkage', () => {
    const foreignActor = result(); foreignActor.output.actor_ptid = 'ptid:bob';
    const foreignCall = result(); foreignCall.callId = 'other';
    const foreignTool = result(); foreignTool.toolName = 'local_camera_capture';
    const foreignObject = result(); foreignObject.output.post_id = '124';
    const privatePost = result(); privatePost.output.visibility = 'private';
    const invalidSequence = result(); invalidSequence.output.sequence = '01';
    const malformed = result(); malformed.output.public_post_ref = 'https://station/post/123';
    for (const body of [foreignActor, foreignCall, foreignTool, foreignObject, privatePost,
      invalidSequence, malformed, result('FAILED'), { ...result(), ok: false }]) {
      const { events, reading } = receipts(JSON.stringify(body), 'attempt', true, name);
      expect(agentPlatformReceiptHints(reading, events, actor)).toEqual([]);
    }
    for (const data of [receipts('发布成功', 'attempt', true, name),
      receipts(JSON.stringify(result()), 'other', true, name),
      receipts(JSON.stringify(result()), 'attempt', false, name)]) {
      expect(agentPlatformReceiptHints(data.reading, data.events, actor)).toEqual([]);
    }
  });
});
