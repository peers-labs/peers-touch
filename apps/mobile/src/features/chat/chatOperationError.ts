import { mobileErrorKey, type MobileTranslationFn } from '../../app/mobileError';
import { MobileMutationAdmissionError } from '../../runtimes/mutationAdmission';
import { readableErrorMessage } from '../../utils/errorMessage';
import { resolveTransportErrorText } from '../../utils/networkError';

export const CHAT_SEND_WRITE_BLOCKED_KEY = 'mobile.chat.send.writeBlocked';

/**
 * Resolves a chat operation failure into user-facing copy.
 *
 * Mutation admission failures carry a stable code and a locale-key message;
 * the send boundary must never render that raw key. Native transport/gateway
 * diagnostics (`mobile.stationTransport.network.*`, `GET /path: ...
 * (GATEWAY_ERROR)`) collapse to the generic network/request copy. Other native
 * errors are translated when they themselves are locale keys, while ordinary
 * human-readable transport text is preserved for diagnosis.
 */
export function chatOperationFailureText(
  error: unknown,
  t: MobileTranslationFn,
): string {
  if (error instanceof MobileMutationAdmissionError) {
    return t(CHAT_SEND_WRITE_BLOCKED_KEY);
  }
  const transportText = resolveTransportErrorText(
    t,
    error,
    'mobile.auth.errorGeneric',
  );
  if (transportText) return transportText;
  const raw = readableErrorMessage(error, '');
  if (!raw) return t('mobile.auth.errorGeneric');
  const key = mobileErrorKey(raw);
  if (key) {
    const translated = t(key);
    if (translated !== key) return translated;
  }
  return raw;
}
