import { useEffect, useRef } from 'react';

import { formatVoiceDuration } from '../../features/chat/voiceFormat';
import type { VoiceLevelMeter } from '../../features/chat/voiceMeter';

const WAVE_BAR_COUNT = 28;
const MIN_BAR_SCALE = 0.14;

export interface ComposerRecordingSurfaceProps {
  readonly seconds: number;
  /** Real mic level source. When absent (acceptance fixture), bars stay static. */
  readonly meter?: VoiceLevelMeter;
}

/**
 * Inline recording surface that occupies the exact same frame as the text
 * field. It is the record-mode center of the unified composer state machine.
 *
 * With a meter it renders the REAL microphone envelope: a rAF loop polls the
 * AnalyserNode and writes bar transforms directly to the DOM, so metering never
 * re-renders React. Without a meter it renders a neutral static waveform.
 */
export function ComposerRecordingSurface({ seconds, meter }: ComposerRecordingSurfaceProps) {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const smoothRef = useRef<number[]>(new Array(WAVE_BAR_COUNT).fill(0));

  useEffect(() => {
    if (!meter) return undefined;
    let frame = 0;
    let cancelled = false;

    const render = () => {
      if (cancelled) return;
      const levels = meter.sample(WAVE_BAR_COUNT);
      const smooth = smoothRef.current;
      for (let i = 0; i < WAVE_BAR_COUNT; i += 1) {
        const target = levels[i] ?? 0;
        // Fast attack, slower release so syllables read as a continuous wave.
        const current = smooth[i] ?? 0;
        const next = target > current
          ? current + (target - current) * 0.55
          : current + (target - current) * 0.18;
        smooth[i] = next;
        const bar = barRefs.current[i];
        if (bar) {
          bar.style.transform = `scaleY(${MIN_BAR_SCALE + next * (1 - MIN_BAR_SCALE)})`;
        }
      }
      frame = window.requestAnimationFrame(render);
    };

    frame = window.requestAnimationFrame(render);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [meter]);

  return (
    <div
      className="composer-recording-surface"
      data-product-surface="chat.voice-recording"
      data-live-meter={meter ? 'true' : undefined}
      role="status"
      aria-live="polite"
    >
      <span className="composer-recording-wave" aria-hidden="true">
        {Array.from({ length: WAVE_BAR_COUNT }, (_, index) => (
          <span
            key={index}
            ref={(node) => { barRefs.current[index] = node; }}
            className="composer-recording-bar"
            style={meter ? undefined : {
              animationDelay: `${(index % 7) * 0.09}s`,
              animationDuration: `${0.68 + (index % 5) * 0.12}s`,
            }}
          />
        ))}
      </span>
      <span
        className="composer-recording-time"
        data-chat-voice-recording-seconds={seconds}
      >
        {formatVoiceDuration(seconds)}
      </span>
    </div>
  );
}
