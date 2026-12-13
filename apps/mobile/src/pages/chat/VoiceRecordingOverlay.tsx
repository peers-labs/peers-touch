import { Button, Icon } from '@peers-touch/ui';

import { useMobileI18n } from '../../app/mobileI18n';
import { formatVoiceDuration } from '../../features/chat/voicePressGesture';

const WAVE_BAR_COUNT = 24;

export interface VoiceRecordingOverlayProps {
  readonly seconds: number;
  readonly cancelArmed: boolean;
  readonly onCancel: () => void;
  readonly onFinish: () => void;
}

/**
 * WeChat-style press-and-hold HUD: elapsed time, deterministic animated
 * waveform and slide-up cancellation hint. The quiet cancel/finish controls
 * remain as the keyboard / tap-to-record fallback and keep the acceptance
 * selectors stable.
 */
export function VoiceRecordingOverlay({
  seconds,
  cancelArmed,
  onCancel,
  onFinish,
}: VoiceRecordingOverlayProps) {
  const { t } = useMobileI18n();
  return (
    <div
      className="voice-recording-overlay"
      data-product-surface="chat.voice-recording"
      data-state={cancelArmed ? 'cancel' : 'recording'}
      role="status"
      aria-live="polite"
    >
      <div className="voice-recording-hud">
        <div className={`voice-recording-emblem${cancelArmed ? ' is-cancel' : ''}`}>
          <Icon iconId={cancelArmed ? 'delete' : 'mic'} size={30} />
        </div>
        <div className="voice-recording-wave" aria-hidden="true">
          {Array.from({ length: WAVE_BAR_COUNT }, (_, index) => (
            <span
              key={index}
              className="voice-wave-bar"
              style={{
                animationDelay: `${(index % 7) * 0.09}s`,
                animationDuration: `${0.68 + (index % 5) * 0.12}s`,
              }}
            />
          ))}
        </div>
        <div className="voice-recording-time" data-chat-voice-recording-seconds={seconds}>
          {formatVoiceDuration(seconds)}
        </div>
        <div className={`voice-recording-hint${cancelArmed ? ' is-cancel' : ''}`}>
          {cancelArmed
            ? t('mobile.chat.voiceCancelReleaseHint')
            : t('mobile.chat.voiceHoldHint')}
        </div>
        <div className="voice-recording-fallback-actions">
          <Button
            actionId="chat.voice.cancel"
            emphasis="quiet"
            density="compact"
            tone={cancelArmed ? 'danger' : 'neutral'}
            onActivate={onCancel}
          >
            {t('chat.social.composer.cancelRecord')}
          </Button>
          <Button
            actionId="chat.voice.finish"
            emphasis="primary"
            density="compact"
            leading={<Icon iconId="square" size={14} />}
            onActivate={onFinish}
          >
            {t('chat.social.composer.finishRecord')}
          </Button>
        </div>
      </div>
    </div>
  );
}
