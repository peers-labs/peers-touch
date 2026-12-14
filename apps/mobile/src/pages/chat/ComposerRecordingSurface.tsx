import { formatVoiceDuration } from '../../features/chat/voiceFormat';

const WAVE_BAR_COUNT = 28;

export interface ComposerRecordingSurfaceProps {
  readonly seconds: number;
}

/**
 * Inline recording surface that occupies the exact same frame as the text
 * field. It is the record-mode center of the unified composer state machine:
 * animated waveform plus elapsed time, never a modal.
 */
export function ComposerRecordingSurface({ seconds }: ComposerRecordingSurfaceProps) {
  return (
    <div
      className="composer-recording-surface"
      data-product-surface="chat.voice-recording"
      role="status"
      aria-live="polite"
    >
      <span className="composer-recording-wave" aria-hidden="true">
        {Array.from({ length: WAVE_BAR_COUNT }, (_, index) => (
          <span
            key={index}
            className="composer-recording-bar"
            style={{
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
