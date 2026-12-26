import type { TurnDirectionProjection } from '../../store/chatTurnDirections';

/**
 * Shared eligibility rules for submitting a turn direction (steer). The
 * visible Adjust button and the Alt+Enter keyboard shortcut must resolve the
 * same Station-owned boundary and draft constraints so they can never diverge.
 */
export interface TurnDirectionAvailabilityInput {
  record: TurnDirectionProjection | undefined;
  hydrated: boolean;
  /** Local staged attachment drafts (not yet uploaded references). */
  hasLocalAttachments: boolean;
  /** Persisted composer references from other surfaces. */
  hasReferences: boolean;
  text: string;
}

const STEER_BOUNDARIES = new Set(['running_tool', 'settled']);
const MAX_DIRECTION_BYTES = 16 * 1024;

/** Whether the direction control itself should be rendered for this record. */
export function isTurnDirectionControlVisible(record: TurnDirectionProjection | undefined): boolean {
  if (!record) return false;
  return Boolean(
    record.active
      || record.retryText
      || STEER_BOUNDARIES.has(record.response?.boundaryState ?? ''),
  );
}

/**
 * Returns the i18n reason key when submission is blocked, or undefined when
 * the direction can be submitted (including the "check original" retry state).
 */
export function getTurnDirectionAvailability({
  record,
  hydrated,
  hasLocalAttachments,
  hasReferences,
  text,
}: TurnDirectionAvailabilityInput): string | undefined {
  if (!isTurnDirectionControlVisible(record)) return undefined;
  if (!record) return undefined;
  if (!hydrated) return 'chat.direction.restoring';
  if (hasLocalAttachments || hasReferences) return 'chat.direction.textOnly';
  if (!text.trim()) return 'chat.direction.inputRequired';
  if (new TextEncoder().encode(text).length > MAX_DIRECTION_BYTES) return 'chat.direction.tooLong';
  if (record.submitting) return 'chat.direction.submitting';
  if (record.retryText === text) return undefined;
  if (record.phase !== 'ready') return 'chat.direction.boundaryLoading';
  if (!STEER_BOUNDARIES.has(record.response?.boundaryState ?? '')) {
    return 'chat.direction.boundaryClosed';
  }
  return undefined;
}
