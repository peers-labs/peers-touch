/**
 * networkError.ts — Shared transport/gateway error classification.
 *
 * Native Rust transport failures and the gateway boundary encode machine
 * diagnostics as stable strings such as
 * `mobile.stationTransport.network.moments_timeline` or
 * `GET /api/v1/social/friend-requests: mobile.stationTransport.network...
 * (GATEWAY_ERROR)`. These are never user copy: every UI surface resolves them
 * through this module to one of the generic `mobile.errors.*` locale keys.
 *
 * The classifier is pure and React-free so runtimes, stores, and pages can
 * share it without an import cycle.
 */

import { mobileErrorKey, type MobileTranslationFn } from '../app/mobileError';
import { readableErrorMessage } from './errorMessage';

export const MOBILE_NETWORK_ERROR_KEYS = {
  networkUnavailable: 'mobile.errors.networkUnavailable',
  timeout: 'mobile.errors.timeout',
  requestFailed: 'mobile.errors.requestFailed',
} as const;

const SYNTHETIC_GATEWAY_CODES = new Set([
  'GATEWAY_ERROR',
  'GATEWAY_TRANSPORT_ERROR',
]);

/**
 * Gateway diagnostics rendered by older call sites look like
 * `GET /path HTTP 500: <reason>` or carry a `(GATEWAY_ERROR)` code.
 */
const GATEWAY_DIAGNOSTIC_PATTERN =
  /\bGATEWAY_(?:ERROR|TRANSPORT_ERROR)\b|^[A-Z]{2,7}\s+\/\S+(?:\s+HTTP\s+\d{3})?\s*:/;

const TIMEOUT_PATTERN = /timed?\s*out|timeout|deadline/i;

export function isSyntheticGatewayCode(code: unknown): boolean {
  return typeof code === 'string' && SYNTHETIC_GATEWAY_CODES.has(code);
}

/**
 * Picks the most diagnostic string out of an Error/SocialApiError-like value.
 * `SocialApiError.context.message` is the clean inner reason without the
 * `METHOD path:` prefix; plain Errors only expose their full message.
 */
export function transportErrorRaw(value: unknown): string {
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const context = record.context;
    if (context && typeof context === 'object') {
      const contextMessage = (context as Record<string, unknown>).message;
      if (typeof contextMessage === 'string' && contextMessage.trim()) {
        return contextMessage;
      }
    }
  }
  return readableErrorMessage(value, '');
}

/**
 * Returns the generic locale key for a machine-generated transport/gateway
 * failure, or `null` when the value is ordinary human-readable copy that
 * callers should preserve.
 */
export function transportErrorLocaleKey(value: unknown): string | null {
  const raw = transportErrorRaw(value).trim();
  if (!raw) return null;

  const stableKey = mobileErrorKey(raw);
  if (stableKey && stableKey.startsWith('mobile.stationTransport.')) {
    const reasonSegment = stableKey.split('.')[2] ?? '';
    if (reasonSegment === 'network') {
      return MOBILE_NETWORK_ERROR_KEYS.networkUnavailable;
    }
    if (
      reasonSegment === 'deadline'
      || /(?:http[._ ])?(?:408|504)(?![0-9])/i.test(raw)
    ) {
      return MOBILE_NETWORK_ERROR_KEYS.timeout;
    }
    // http.<status> / http_<status> and every other internal transport reason
    // (validation, session scope, decode) collapse to one generic failure.
    return MOBILE_NETWORK_ERROR_KEYS.requestFailed;
  }

  if (GATEWAY_DIAGNOSTIC_PATTERN.test(raw)) {
    return TIMEOUT_PATTERN.test(raw)
      ? MOBILE_NETWORK_ERROR_KEYS.timeout
      : MOBILE_NETWORK_ERROR_KEYS.requestFailed;
  }

  return null;
}

/**
 * Resolves a transport/gateway failure to localized copy. Returns `null` for
 * non-transport values so callers keep their existing key/human-text path.
 */
export function resolveTransportErrorText(
  t: MobileTranslationFn,
  value: unknown,
  fallbackKey: string = MOBILE_NETWORK_ERROR_KEYS.requestFailed,
): string | null {
  const key = transportErrorLocaleKey(value);
  if (!key) return null;
  const translated = t(key);
  if (translated !== key) return translated;
  const fallback = t(fallbackKey);
  return fallback !== fallbackKey ? fallback : t('mobile.auth.errorGeneric');
}
