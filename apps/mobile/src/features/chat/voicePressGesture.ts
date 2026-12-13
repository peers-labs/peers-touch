// Pure WeChat-style press-and-hold voice gesture rules.
//
// The pointer event layer only collects coordinates and dispatches actions
// into the reducer; every threshold, phase transition and release decision is
// deterministic here so the interaction can be unit-tested without a DOM.

/** Upward finger travel (CSS px) that arms the cancel zone. */
export const VOICE_SLIDE_CANCEL_DISTANCE_PX = 64;

/** Captures shorter than this are discarded as "too short". */
export const VOICE_MIN_RECORD_MS = 1000;

export type VoicePressPhase =
  | 'idle'
  | 'pressing'
  | 'recording'
  | 'cancelArmed';

export interface VoicePressState {
  readonly phase: VoicePressPhase;
  readonly startY: number | null;
  readonly cancelArmed: boolean;
}

export type VoicePressAction =
  | { readonly type: 'press'; readonly y: number }
  | { readonly type: 'recording-started' }
  | { readonly type: 'move'; readonly y: number }
  | { readonly type: 'release' }
  | { readonly type: 'cancel' }
  | { readonly type: 'reset' };

export const initialVoicePressState: VoicePressState = {
  phase: 'idle',
  startY: null,
  cancelArmed: false,
};

/** Positive value means the pointer moved upward from the press origin. */
export function voiceSlideUpDistance(startY: number, currentY: number): number {
  return startY - currentY;
}

export function isVoiceCancelArmed(
  startY: number,
  currentY: number,
  thresholdPx: number = VOICE_SLIDE_CANCEL_DISTANCE_PX,
): boolean {
  return voiceSlideUpDistance(startY, currentY) >= thresholdPx;
}

export type VoiceReleaseOutcome = 'send' | 'cancel' | 'tooShort';

export interface VoiceReleaseDecision {
  readonly cancelArmed: boolean;
  readonly durationMs: number;
  readonly minDurationMs?: number;
}

export function resolveVoiceReleaseOutcome(
  decision: VoiceReleaseDecision,
): VoiceReleaseOutcome {
  if (decision.cancelArmed) return 'cancel';
  if (decision.durationMs < (decision.minDurationMs ?? VOICE_MIN_RECORD_MS)) {
    return 'tooShort';
  }
  return 'send';
}

/**
 * Pointer-up routing depends on whether the async capture has actually
 * started. Releasing before activation must not stop the in-flight start:
 * `stopRecording` bumps the capture generation and would invalidate it.
 * Such a release is promoted to latch mode so the start survives and the HUD
 * stays open for the explicit finish/cancel controls.
 */
export type VoicePointerReleaseRoute = 'cancel' | 'finish' | 'promote-latch';

export interface VoicePointerReleaseDecision {
  readonly cancelArmed: boolean;
  readonly recordingActive: boolean;
}

export function resolveVoicePointerReleaseRoute(
  decision: VoicePointerReleaseDecision,
): VoicePointerReleaseRoute {
  if (decision.cancelArmed) return 'cancel';
  if (decision.recordingActive) return 'finish';
  return 'promote-latch';
}

/** mm:ss for the recording HUD; negative or fractional input is clamped. */
export function formatVoiceDuration(totalSeconds: number): string {
  const safeSeconds = Number.isFinite(totalSeconds)
    ? Math.max(0, Math.floor(totalSeconds))
    : 0;
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function voicePressReducer(
  state: VoicePressState,
  action: VoicePressAction,
): VoicePressState {
  switch (action.type) {
    case 'press':
      return { phase: 'pressing', startY: action.y, cancelArmed: false };
    case 'recording-started':
      if (state.phase === 'idle') return state;
      return {
        ...state,
        phase: state.cancelArmed ? 'cancelArmed' : 'recording',
      };
    case 'move': {
      if (state.phase === 'idle' || state.startY === null) return state;
      const armed = isVoiceCancelArmed(state.startY, action.y);
      if (armed === state.cancelArmed) return state;
      return {
        ...state,
        cancelArmed: armed,
        phase: armed
          ? 'cancelArmed'
          : state.phase === 'pressing'
            ? 'pressing'
            : 'recording',
      };
    }
    case 'release':
    case 'cancel':
    case 'reset':
      return initialVoicePressState;
    default:
      return state;
  }
}
