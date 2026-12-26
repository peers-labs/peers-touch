import { buildStationUrl } from './stationRegistry';

export interface DevStationEnv {
  DEV?: boolean | string;
  VITE_DEFAULT_STATION_URL?: string;
  VITE_ACCEPTANCE_HARNESS?: string;
}

/**
 * Development convenience only: the local-dev scripts export the Profile
 * Station through VITE_DEFAULT_STATION_URL. Packaged builds and acceptance
 * harnesses never auto-provision it, preserving explicit Station entry for
 * those surfaces (the X Config tier still supplies cloud suggestions).
 */
export function resolveDevDefaultStationUrl(
  env: DevStationEnv = import.meta.env as unknown as DevStationEnv,
): string {
  if (env.DEV !== true) return '';
  if (env.VITE_ACCEPTANCE_HARNESS === '1') return '';
  const raw = env.VITE_DEFAULT_STATION_URL?.trim();
  if (!raw) return '';
  return buildStationUrl(raw) ?? '';
}
