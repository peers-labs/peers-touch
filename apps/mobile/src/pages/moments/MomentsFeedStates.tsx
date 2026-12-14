/**
 * MomentsFeedStates.tsx — Empty, unavailable, and policy state renderers.
 *
 * Pure renderers for feed edge cases: empty, loading, error, unavailable,
 * and policy violation. All text uses i18n keys. Presentational only.
 */

import { Button, Icon } from '@peers-touch/ui';
import { ShieldCheck } from 'lucide-react';

import { useMobileI18n } from '../../app/mobileI18n';
import { resolveTransportErrorText } from '../../utils/networkError';

export type MomentErrorTranslator = (
  key: string,
  params?: Record<string, string | number>,
) => string;

const MOMENT_I18N_KEY_PATTERN = /^(?:mobile\.)?moments\.[A-Za-z0-9_.]+$/;
const MACHINE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,}$/;

/**
 * Gateway/runtime failures can arrive as i18n keys (for example
 * `moments.publicFeed.writerRequired`) or raw native error codes. The UI must
 * never paint a bare key or machine code: transport diagnostics collapse to the
 * generic network copy, known keys are translated, while unrecognized codes
 * fall back to a localized explanation. Human-readable messages pass through
 * unchanged.
 */
export function resolveMomentErrorText(
  t: MomentErrorTranslator,
  raw: string | null | undefined,
  fallbackKey = 'mobile.moments.feed.errorHint',
): string {
  const value = (raw ?? '').trim();
  if (!value) return t(fallbackKey);
  const transportText = resolveTransportErrorText(t, value, fallbackKey);
  if (transportText) return transportText;
  if (MOMENT_I18N_KEY_PATTERN.test(value)) {
    const translated = t(value);
    return translated !== value ? translated : t(fallbackKey);
  }
  if (MACHINE_CODE_PATTERN.test(value)) return t(fallbackKey);
  return value;
}

export function isWriterRequiredReason(raw: string | null | undefined): boolean {
  return typeof raw === 'string' && raw.includes('writerRequired');
}

export function MomentsFeedEmpty() {
  const { t } = useMobileI18n();

  return (
    <div
      className="moments-state moments-state--empty"
      data-product-surface="moments.feed-empty"
      role="status"
    >
      <span className="moments-state__icon" aria-hidden="true">
        <Icon iconId="inbox" size={28} strokeWidth={1.5} />
      </span>
      <h3 className="moments-state__title">{t('mobile.moments.feed.empty')}</h3>
      <span className="moments-state__body">{t('mobile.moments.feed.emptyHint')}</span>
    </div>
  );
}

export function MomentsFeedLoading({
  productSurface = 'moments.feed-loading',
}: {
  readonly productSurface?: string;
} = {}) {
  const { t } = useMobileI18n();

  return (
    <div
      className="moments-state moments-state--loading"
      data-product-surface={productSurface}
      role="status"
    >
      <span className="moments-state__icon" aria-hidden="true">
        <Icon iconId="refresh-cw" size={26} className="moments-state__spinner" />
      </span>
      <span className="moments-state__body">{t('mobile.moments.feed.loading')}</span>
    </div>
  );
}

interface MomentsFeedErrorProps {
  readonly message: string;
  readonly onRetry: () => void;
}

export function MomentsFeedError({ message: errorMessage, onRetry }: MomentsFeedErrorProps) {
  const { t } = useMobileI18n();
  const body = resolveMomentErrorText(t, errorMessage);

  return (
    <div
      className="moments-state moments-state--error"
      data-product-surface="moments.feed-error"
      role="alert"
    >
      <span className="moments-state__icon" aria-hidden="true">
        <Icon iconId="wifi-off" size={28} strokeWidth={1.5} />
      </span>
      <h3 className="moments-state__title">{t('mobile.moments.feed.error')}</h3>
      <span className="moments-state__body">{body}</span>
      <Button
        actionId="moments.feed.retry"
        leading={<Icon iconId="refresh-cw" size={14} />}
        onActivate={onRetry}
      >
        {t('mobile.moments.feed.retry')}
      </Button>
    </div>
  );
}

interface MomentsUnavailableProps {
  readonly reason?: string;
  readonly onRetry: () => void;
  readonly busy?: boolean;
  readonly productSurface?: string;
}

export function MomentsUnavailable({
  reason,
  onRetry,
  busy = false,
  productSurface = 'moments.unavailable',
}: MomentsUnavailableProps) {
  const { t } = useMobileI18n();
  const writerRequired = isWriterRequiredReason(reason);
  const body = resolveMomentErrorText(
    t,
    reason,
    'mobile.moments.unavailable.description',
  );

  return (
    <div
      className="moments-state moments-state--unavailable"
      data-product-surface={productSurface}
      data-reason-kind={writerRequired ? 'writer-required' : undefined}
      role="alert"
    >
      <span className="moments-state__icon" aria-hidden="true">
        {writerRequired ? (
          <ShieldCheck size={28} strokeWidth={1.6} />
        ) : (
          <Icon iconId="warning" size={28} strokeWidth={1.5} />
        )}
      </span>
      <h3 className="moments-state__title">
        {writerRequired
          ? t('mobile.moments.unavailable.writerTitle')
          : t('mobile.moments.unavailable.title')}
      </h3>
      <span className="moments-state__body">{body}</span>
      <Button
        actionId="moments.unavailable.retry"
        execution={busy ? 'pending' : 'idle'}
        executionLabel={t('mobile.moments.feed.refreshing')}
        onActivate={onRetry}
      >
        {busy ? t('mobile.moments.feed.refreshing') : t('mobile.moments.unavailable.retry')}
      </Button>
    </div>
  );
}

interface MomentsPolicyViolationProps {
  readonly blocked?: boolean;
  readonly productSurface?: string;
}

export function MomentsPolicyViolation({
  blocked,
  productSurface = 'moments.filtered-empty',
}: MomentsPolicyViolationProps) {
  const { t } = useMobileI18n();

  return (
    <div
      className="moments-state moments-state--policy"
      data-product-surface={productSurface}
      role="alert"
    >
      <span className="moments-state__icon" aria-hidden="true">
        <Icon iconId="shield-alert" size={28} strokeWidth={1.5} />
      </span>
      <h3 className="moments-state__title">
        {blocked
          ? t('mobile.moments.policy.blocked')
          : t('mobile.moments.policy.violation')}
      </h3>
      <span className="moments-state__body">
        {blocked
          ? t('mobile.moments.policy.blockedHint')
          : t('mobile.moments.policy.violationHint')}
      </span>
    </div>
  );
}
