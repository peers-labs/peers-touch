/** Minimum captured duration before a voice note is accepted. */
export const VOICE_MIN_RECORD_MS = 1000;

/** mm:ss for the inline recording surface; negative/fractional input is clamped. */
export function formatVoiceDuration(totalSeconds: number): string {
  const safeSeconds = Number.isFinite(totalSeconds)
    ? Math.max(0, Math.floor(totalSeconds))
    : 0;
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
