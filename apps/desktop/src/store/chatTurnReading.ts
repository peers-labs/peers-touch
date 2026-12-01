import { createDesktopStore } from './createDesktopStore';
import type { TurnReadingRecord } from './streaming/orderedTurnReading';

export interface TurnReadingScope {
  actorId: string;
  stationPeerId: string;
  epoch: number;
}

export function turnReadingKey(conversationId: string, turnId: string): string {
  return JSON.stringify([conversationId, turnId]);
}

interface ChatTurnReadingState {
  scope: TurnReadingScope | null;
  records: Record<string, TurnReadingRecord>;
}

// Writes belong exclusively to chatRuntime's reading owner.
export const useChatTurnReadingStore = createDesktopStore<ChatTurnReadingState>(
  'chatTurnReading',
  () => ({ scope: null, records: {} }),
);
