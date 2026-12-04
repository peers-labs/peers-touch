import type { TFunction } from 'i18next';

/**
 * Turn working time for the folded turn header. Returns undefined when the
 * runtime never reported a duration so the header keeps just its chevron.
 */
export function formatTurnDuration(t: TFunction, seconds: number | undefined): string | undefined {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return undefined;
  const totalSeconds = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(totalSeconds / 60);
  const restSeconds = totalSeconds % 60;
  return minutes > 0
    ? t('chat.turnRecord.workedMinutes', { minutes, seconds: restSeconds })
    : t('chat.turnRecord.workedSeconds', { seconds: restSeconds });
}
