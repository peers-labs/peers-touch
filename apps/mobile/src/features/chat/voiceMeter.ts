/**
 * Real microphone level metering for the inline recording waveform.
 *
 * The recorder hook owns a Web Audio `AnalyserNode`; the waveform surface polls
 * `VoiceLevelMeter.sample` on its own rAF loop and writes bar transforms
 * directly, so 60fps metering never re-renders the large ChatPage tree.
 */
export interface VoiceLevelMeter {
  /**
   * Returns `barCount` normalized levels in `[0, 1]` derived from the current
   * time-domain microphone envelope. Returns zeros before the analyser exists
   * or after teardown.
   */
  sample: (barCount: number) => number[];
}

/**
 * Maps a byte time-domain buffer (128 center = silence) into `barCount`
 * RMS-amplitude levels. Applies a noise gate and gentle gain so quiet speech
 * still moves the bars while room noise stays near zero.
 */
export function computeWaveLevels(timeData: ArrayLike<number>, barCount: number): number[] {
  const levels = new Array<number>(barCount).fill(0);
  if (barCount <= 0 || timeData.length === 0) return levels;

  const bucketSize = timeData.length / barCount;
  const noiseFloor = 6; // RMS below this (byte units) is treated as silence.
  const gain = 3.2;

  for (let bar = 0; bar < barCount; bar += 1) {
    const start = Math.floor(bar * bucketSize);
    const end = Math.max(start + 1, Math.floor((bar + 1) * bucketSize));
    let sumSquares = 0;
    let count = 0;
    for (let i = start; i < end && i < timeData.length; i += 1) {
      const centered = (timeData[i] - 128) / 128; // -1..1
      sumSquares += centered * centered;
      count += 1;
    }
    const rms = count > 0 ? Math.sqrt(sumSquares / count) * 128 : 0;
    const gated = Math.max(0, rms - noiseFloor) / (128 - noiseFloor);
    levels[bar] = Math.min(1, gated * gain);
  }
  return levels;
}

/** A meter that always reports silence; used when Web Audio is unavailable. */
export const silentVoiceMeter: VoiceLevelMeter = {
  sample: (barCount) => new Array<number>(Math.max(0, barCount)).fill(0),
};
