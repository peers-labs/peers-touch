import { createDesktopStore } from './createDesktopStore';
import type { ListTurnDirectionsResponse } from '../gen/proto/domain/agent/agent_pb';
import type { TurnReadingScope } from './chatTurnReading';

export interface TurnDirectionProjection {
  conversationId: string;
  turnId: string;
  response?: ListTurnDirectionsResponse;
  phase: 'loading' | 'ready' | 'unavailable';
  active: boolean;
  submitting: boolean;
  withdrawingId?: string;
  errorKey?: string;
  retryText?: string;
}

interface TurnDirectionsState {
  scope: TurnReadingScope | null;
  targetKey: string | null;
  hydrated: boolean;
  records: Record<string, TurnDirectionProjection>;
}

export function turnDirectionKey(conversationId: string, turnId: string): string {
  return JSON.stringify([conversationId, turnId]);
}

// chatRuntime owns commands, persistence, events and reconciliation.
export const useChatTurnDirectionsStore = createDesktopStore<TurnDirectionsState>(
  'chatTurnDirections',
  () => ({ scope: null, targetKey: null, hydrated: false, records: {} }),
);
