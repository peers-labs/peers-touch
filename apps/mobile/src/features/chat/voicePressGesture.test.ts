import { describe, expect, it } from 'vitest';

import {
  formatVoiceDuration,
  initialVoicePressState,
  isVoiceCancelArmed,
  resolveVoicePointerReleaseRoute,
  resolveVoiceReleaseOutcome,
  voicePressReducer,
  VOICE_MIN_RECORD_MS,
  VOICE_SLIDE_CANCEL_DISTANCE_PX,
} from './voicePressGesture';

describe('voice press gesture pure rules', () => {
  it('arms cancel only after the upward slide crosses the threshold', () => {
    const startY = 300;
    expect(isVoiceCancelArmed(startY, 300)).toBe(false);
    expect(isVoiceCancelArmed(startY, 300 - VOICE_SLIDE_CANCEL_DISTANCE_PX + 1)).toBe(false);
    expect(isVoiceCancelArmed(startY, 300 - VOICE_SLIDE_CANCEL_DISTANCE_PX)).toBe(true);
    expect(isVoiceCancelArmed(startY, 100)).toBe(true);
  });

  it('does not arm for downward movement', () => {
    expect(isVoiceCancelArmed(300, 380)).toBe(false);
  });

  it('resolves release outcomes with cancel taking precedence', () => {
    expect(resolveVoiceReleaseOutcome({ cancelArmed: true, durationMs: 5000 })).toBe('cancel');
    expect(resolveVoiceReleaseOutcome({ cancelArmed: false, durationMs: VOICE_MIN_RECORD_MS })).toBe('send');
    expect(resolveVoiceReleaseOutcome({ cancelArmed: false, durationMs: VOICE_MIN_RECORD_MS - 1 })).toBe('tooShort');
    expect(
      resolveVoiceReleaseOutcome({ cancelArmed: false, durationMs: 250, minDurationMs: 100 }),
    ).toBe('send');
  });

  it('resolves release routing by cancel zone and capture activation', () => {
    expect(
      resolveVoicePointerReleaseRoute({ cancelArmed: true, recordingActive: true }),
    ).toBe('cancel');
    expect(
      resolveVoicePointerReleaseRoute({ cancelArmed: true, recordingActive: false }),
    ).toBe('cancel');
    expect(
      resolveVoicePointerReleaseRoute({ cancelArmed: false, recordingActive: true }),
    ).toBe('finish');
    // A quick tap releases before getUserMedia resolves: promote to latch so
    // the in-flight start is not invalidated by a premature stop.
    expect(
      resolveVoicePointerReleaseRoute({ cancelArmed: false, recordingActive: false }),
    ).toBe('promote-latch');
  });

  it('formats durations as mm:ss and clamps invalid input', () => {
    expect(formatVoiceDuration(0)).toBe('00:00');
    expect(formatVoiceDuration(7)).toBe('00:07');
    expect(formatVoiceDuration(65)).toBe('01:05');
    expect(formatVoiceDuration(3661)).toBe('61:01');
    expect(formatVoiceDuration(-3)).toBe('00:00');
    expect(formatVoiceDuration(Number.NaN)).toBe('00:00');
  });

  it('runs the press state machine through cancel arming and release', () => {
    let state = voicePressReducer(initialVoicePressState, { type: 'press', y: 400 });
    expect(state.phase).toBe('pressing');
    expect(state.cancelArmed).toBe(false);

    state = voicePressReducer(state, { type: 'move', y: 400 - VOICE_SLIDE_CANCEL_DISTANCE_PX });
    expect(state.phase).toBe('cancelArmed');
    expect(state.cancelArmed).toBe(true);

    // Sliding back down disarms and restores the recording phase.
    state = voicePressReducer(state, { type: 'recording-started' });
    expect(state.phase).toBe('cancelArmed');
    state = voicePressReducer(state, { type: 'move', y: 390 });
    expect(state.phase).toBe('recording');
    expect(state.cancelArmed).toBe(false);

    state = voicePressReducer(state, { type: 'release' });
    expect(state).toEqual(initialVoicePressState);
  });

  it('ignores move events before a press and resets from any phase', () => {
    expect(voicePressReducer(initialVoicePressState, { type: 'move', y: 10 })).toBe(initialVoicePressState);
    const pressed = voicePressReducer(initialVoicePressState, { type: 'press', y: 10 });
    const canceled = voicePressReducer(pressed, { type: 'cancel' });
    expect(canceled).toEqual(initialVoicePressState);
  });
});
