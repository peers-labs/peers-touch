import { invoke } from '@tauri-apps/api/core';

import type { MobileAuthSession } from '../features/auth/authSession';
import {
  assertSessionReadAdmission,
  assertSessionWriteAdmission,
  runAfterAuthenticated401,
  type SessionAdmission,
} from '../runtimes/sessionRuntime';
import { secureRandomUuid } from '../utils/randomIdentity';

export type StationTransportOperation =
  | { operationId: 'agent'; operation: AgentTransportOperation; body_bytes: number[] }
  | { operationId: 'actor_profile_get' }
  | {
    operationId: 'actor_profile_update';
    input: {
      display_name?: string;
      note?: string;
      avatar?: string;
      header?: string;
      region?: string;
      timezone?: string;
      default_visibility?: string;
      manually_approves_followers?: boolean;
      message_permission?: string;
      auto_expire_days?: number;
      discoverability?: string;
      observed_revision: string;
    };
  }
  | { operationId: 'actor_profile_get_peer'; ptid: string }
  | { operationId: 'actor_search'; query: string }
  | { operationId: 'federation_contexts_list' }
  | { operationId: 'federation_resolve'; federation_id: string; handle: string }
  | { operationId: 'federation_catalog_search'; federation_id: string; prefix: string; page_size: number }
  | { operationId: 'notification_list'; limit: number; cursor?: string }
  | { operationId: 'notification_unread_counts' }
  | { operationId: 'notification_mark_read'; notification_ids: string[] }
  | { operationId: 'notification_mark_all_read'; category: number }
  | { operationId: 'notification_delete'; notification_ids: string[] }
  | { operationId: 'notification_preferences_get' }
  | {
    operationId: 'notification_preferences_update';
    input: {
      updates: {
        category: number;
        enabled: boolean;
        push_enabled: boolean;
        sound_enabled: boolean;
      }[];
      observed_revision: string;
    };
  }
  | { operationId: 'conversation_members_list'; conversation_id: string }
  | { operationId: 'conversation_member_settings_get'; conversation_id: string }
  | {
    operationId: 'conversation_member_settings_update';
    input: {
      conversation_id: string;
      settings: {
        nickname?: string;
        muted?: boolean;
        pinned?: boolean;
        alert_enabled?: boolean;
        background?: string;
      };
    };
  }
  | {
    operationId: 'social_friend_requests_list';
    state: number;
    limit: number;
    offset: number;
  }
  | { operationId: 'social_follow'; target_actor_ptid: string }
  | { operationId: 'social_unfollow'; target_actor_ptid: string }
  | { operationId: 'social_blocked_list'; limit: number; cursor?: string }
  | { operationId: 'social_friendship_status'; target_actor_ptid: string }
  | { operationId: 'social_circles_list'; limit: number; cursor?: string }
  | {
    operationId: 'social_circle_create';
    name: string;
    description?: string;
    member_ptids: string[];
  }
  | {
    operationId: 'social_circle_update';
    circle_id: string;
    name: string;
    description?: string;
  }
  | { operationId: 'social_circle_delete'; circle_id: string }
  | {
    operationId: 'social_circle_members_list';
    circle_id: string;
    limit: number;
    cursor?: string;
  }
  | {
    operationId: 'social_circle_members_add';
    circle_id: string;
    member_ptids: string[];
  }
  | {
    operationId: 'social_circle_members_remove';
    circle_id: string;
    member_ptids: string[];
  }
  | {
    operationId: 'moments_timeline';
    timeline_type: number;
    actor_ptid?: string;
    sort?: number;
    cursor?: string;
    limit: number;
  }
  | { operationId: 'moments_post_get'; post_id: string; home_station?: string }
  | { operationId: 'moments_private_delete'; post_id: string }
  | {
    operationId: 'moments_comments_list';
    post_id: string;
    cursor?: string;
    limit: number;
    anchor_comment_id?: string;
  }
  | { operationId: 'oss_download'; key: string }
  | { operationId: 'presence_heartbeat'; reason: string }
  | { operationId: 'presence_offline'; reason: string }
  | {
    operationId: 'realtime_signal_send';
    recipient_ptid: string;
    session_ulid: string;
    kind: string;
    payload_b64: string;
    call_id: string;
    device_id: string;
  }
  | {
    operationId: 'realtime_call_resolution_get';
    call_id: string;
    peer_actor_ptid: string;
  }
  | { operationId: 'group_call_join'; group_ulid: string }
  | { operationId: 'group_call_status'; group_ulid: string }
  | { operationId: 'group_call_decline'; group_ulid: string; room_sid: string }
  | { operationId: 'turn_ice_servers' };

export type AgentTransportOperation =
  | 'browser_session' | 'terminal_session' | 'sandbox_terminal_read'
  | 'scheduled_jobs' | 'scheduled_job' | 'scheduled_job_runs'
  | 'task_artifacts' | 'artifact_versions' | 'turn_artifacts'
  | 'ensure_personal_assistant' | 'list' | 'get' | 'update' | 'delete_preview'
  | 'conversation_list' | 'conversation_get' | 'search_history' | 'resolve_search_hit'
  | 'messages' | 'execute_turn' | 'submit_turn' | 'queue_list' | 'cancel_turn'
  | 'queue_edit' | 'queue_cancel' | 'queue_control' | 'resolve_admission'
  | 'models' | 'runtime_default' | 'turn_diagnostics';

export type StationRealtimeSubscription =
  | { purpose: 'social'; resume_cursor: string }
  | { purpose: 'agent_events'; agent_id: string; task_id?: string; after_event_seq: string }
  | { purpose: 'agent_directory' }
  | {
    purpose: 'agent_turn'; conversation_id: string; turn_id: string;
    attempt_id: string; after_sequence: string; replay_only: boolean;
  };

export interface StationTransportResponse {
  readonly status: number;
  readonly contentType: string;
  readonly bodyBytes: number[];
}

export interface StationRealtimeHandle {
  readonly streamId: number;
}

export interface StationRealtimeEvent {
  readonly streamId: number;
  readonly purpose: StationRealtimeSubscription['purpose'];
  readonly kind: 'connected' | 'chunk' | 'closed' | 'error';
  readonly chunkBytes: number[];
}

export const MOBILE_STATION_REALTIME_EVENT = 'mobile:station-realtime';

export class StationTransportHttpError extends Error {
  readonly response: StationTransportResponse;

  constructor(response: StationTransportResponse) {
    super(`mobile.stationTransport.http.${response.status}`);
    this.name = 'StationTransportHttpError';
    this.response = response;
  }
}

export async function executeStationOperation(
  session: MobileAuthSession,
  operation: StationTransportOperation,
  signal?: AbortSignal,
): Promise<StationTransportResponse> {
  return executeNativeStationOperation(
    'station_transport_execute',
    session,
    operation,
    signal,
  );
}

export async function executeNativeStationOperation(
  command: 'station_transport_execute' | 'social_adapter_execute',
  session: MobileAuthSession,
  operation: StationTransportOperation,
  signal?: AbortSignal,
): Promise<StationTransportResponse> {
  throwIfAborted(signal);
  const admission = operationAdmission(operation);
  const response = await runAfterAuthenticated401(
    async () => {
      throwIfAborted(signal);
      const active = requireCurrentSession(session, admission);
      const response = await invokeCancellable<StationTransportResponse>(
        command,
        {
          stationPeerId: active.stationPeerId,
          actorPtid: active.actorPtid,
          sessionId: active.sessionId,
          operation,
        },
        signal,
      );
      if (response.status === 401) {
        throw new StationTransportHttpError(response);
      }
      assertCurrentResult(session, active.sessionId);
      return response;
    },
    (error) => error instanceof StationTransportHttpError
      && error.response.status === 401,
    admission,
  );
  throwIfAborted(signal);
  return response;
}

export async function startStationRealtime(
  session: MobileAuthSession,
  resumeCursor: string,
  signal?: AbortSignal,
): Promise<StationRealtimeHandle> {
  return startStationSubscription(session, { purpose: 'social', resume_cursor: resumeCursor }, signal);
}

export async function startStationSubscription(
  session: MobileAuthSession,
  subscription: StationRealtimeSubscription,
  signal?: AbortSignal,
): Promise<StationRealtimeHandle> {
  return runAfterAuthenticated401(
    async () => {
      const active = requireCurrentSession(session, 'read');
      const handle = await invokeCancellable<StationRealtimeHandle>(
        'station_realtime_start',
        {
          stationPeerId: active.stationPeerId,
          actorPtid: active.actorPtid,
          sessionId: active.sessionId,
          subscription,
        },
        signal,
      );
      try {
        assertCurrentResult(session, active.sessionId);
        return handle;
      } catch (error) {
        await stopStationRealtime(handle.streamId).catch(() => undefined);
        throw error;
      }
    },
    isNativeAuthenticated401,
    'read',
  );
}

export function stopStationRealtime(streamId: number): Promise<void> {
  return invoke<void>('station_realtime_stop', { input: { streamId } });
}

export function responseBytes(response: StationTransportResponse): Uint8Array {
  return Uint8Array.from(response.bodyBytes);
}

export function responseArrayBuffer(
  response: StationTransportResponse,
): ArrayBuffer {
  const bytes = responseBytes(response);
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

export function responseText(response: StationTransportResponse): string {
  return new TextDecoder().decode(responseBytes(response));
}

export function responseJson(response: StationTransportResponse): unknown {
  const text = responseText(response);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

function requireCurrentSession(
  session: MobileAuthSession,
  admission: SessionAdmission,
) {
  const active = admission === 'write'
    ? assertSessionWriteAdmission()
    : assertSessionReadAdmission();
  if (
    active.stationPeerId !== session.stationPeerId
    || active.actorPtid !== session.actorRef.ptid
    || active.deviceId !== session.deviceId
    || active.lifecycleGeneration !== session.lifecycleGeneration
  ) {
    throw new Error('mobile.stationTransport.sessionScopeMismatch');
  }
  return active;
}

function assertCurrentResult(session: MobileAuthSession, sessionId: string): void {
  if (requireCurrentSession(session, 'read').sessionId !== sessionId) {
    throw new Error('mobile.stationTransport.retiredSessionResult');
  }
}

async function invokeCancellable<T>(
  command:
    | 'station_transport_execute'
    | 'social_adapter_execute'
    | 'station_realtime_start',
  input: Readonly<Record<string, unknown>>,
  signal: AbortSignal | undefined,
): Promise<T> {
  throwIfAborted(signal);
  const requestId = secureRandomUuid(
    'mobile.stationTransport.requestIdentityUnavailable',
  );
  const cancel = () => {
    void invoke<void>('station_transport_cancel', {
      input: { requestId },
    }).catch(() => undefined);
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const result = await invoke<T>(command, {
      input: { requestId, ...input },
    });
    if (signal?.aborted && command === 'station_realtime_start') {
      const handle = result as StationRealtimeHandle;
      await stopStationRealtime(handle.streamId).catch(() => undefined);
    }
    throwIfAborted(signal);
    return result;
  } catch (error) {
    if (signal?.aborted) {
      throw abortError();
    }
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

function operationAdmission(
  operation: StationTransportOperation,
): SessionAdmission {
  switch (operation.operationId) {
    case 'agent':
      return ['list', 'get', 'delete_preview', 'conversation_list', 'conversation_get', 'search_history', 'resolve_search_hit', 'messages', 'queue_list', 'models', 'runtime_default',
        'task_artifacts', 'artifact_versions', 'turn_artifacts', 'turn_diagnostics']
        .includes(operation.operation) ? 'read' : 'write';
    case 'actor_profile_get':
    case 'actor_profile_get_peer':
    case 'actor_search':
    case 'federation_contexts_list':
    case 'federation_resolve':
    case 'federation_catalog_search':
    case 'notification_list':
    case 'notification_unread_counts':
    case 'notification_preferences_get':
    case 'conversation_members_list':
    case 'conversation_member_settings_get':
    case 'social_friend_requests_list':
    case 'social_blocked_list':
    case 'social_friendship_status':
    case 'social_circles_list':
    case 'social_circle_members_list':
    case 'moments_timeline':
    case 'moments_post_get':
    case 'moments_comments_list':
    case 'oss_download':
    case 'realtime_call_resolution_get':
    case 'turn_ice_servers':
      return 'read';
    case 'actor_profile_update':
    case 'notification_mark_read':
    case 'notification_mark_all_read':
    case 'notification_delete':
    case 'notification_preferences_update':
    case 'conversation_member_settings_update':
    case 'social_follow':
    case 'social_unfollow':
    case 'social_circle_create':
    case 'social_circle_update':
    case 'social_circle_delete':
    case 'social_circle_members_add':
    case 'social_circle_members_remove':
    case 'moments_private_delete':
    case 'presence_heartbeat':
    case 'presence_offline':
    case 'realtime_signal_send':
    case 'group_call_join':
    case 'group_call_decline':
      return 'write';
    case 'group_call_status':
      return 'read';
  }
  const exhaustive: never = operation;
  return exhaustive;
}

function isNativeAuthenticated401(error: unknown): boolean {
  const value = error as Partial<{ code: string; message: string }>;
  const text = `${value?.code ?? ''} ${value?.message ?? String(error)}`;
  return /MOBILE_STATION_TRANSPORT/.test(text)
    && /http_401|http\.401/.test(text);
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  throw abortError();
}

function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}
