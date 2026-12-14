import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../app/mobileI18n', () => ({
  useMobileI18n: () => ({ t: (key: string) => key }),
}));

import { VoiceRecordingOverlay } from './VoiceRecordingOverlay';

const NOOP = () => undefined;

function renderOverlay(cancelArmed: boolean, seconds = 8) {
  return renderToStaticMarkup(
    <VoiceRecordingOverlay
      seconds={seconds}
      cancelArmed={cancelArmed}
      onCancel={NOOP}
      onFinish={NOOP}
    />,
  );
}

describe('VoiceRecordingOverlay', () => {
  it('exposes the recording surface, timer and fallback controls', () => {
    const markup = renderOverlay(false);
    expect(markup).toContain('data-product-surface="chat.voice-recording"');
    expect(markup).toContain('data-state="recording"');
    expect(markup).toContain('00:08');
    expect(markup).toContain('mobile.chat.voiceHoldHint');
    expect(markup).toContain('data-action-id="chat.voice.cancel"');
    expect(markup).toContain('data-action-id="chat.voice.finish"');
    // Deterministic waveform bars are rendered, not fabricated level data.
    expect(markup.match(/voice-wave-bar/g)?.length).toBeGreaterThan(10);
  });

  it('switches to the red cancel state with the release-to-cancel hint', () => {
    const markup = renderOverlay(true, 65);
    expect(markup).toContain('data-state="cancel"');
    expect(markup).toContain('01:05');
    expect(markup).toContain('mobile.chat.voiceCancelReleaseHint');
    expect(markup).toContain('is-cancel');
  });
});
