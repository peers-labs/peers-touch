import type { MessagingMessageProjection } from '../../services/mobileCommands';

/**
 * T7 sender-facing delivery verdict.
 *
 * The canonical `MessagingMessageProjection.state` has ten lifecycle values.
 * This module folds them into the visual verdict used by the mobile chat
 * footer and the attached anomaly strip. It is a pure mapping: no React, no
 * i18n, no I/O, so the state -> glyph / copy-key / retryability contract is
 * unit-testable. Copy is resolved by the component through `t()`.
 *
 * Tick semantics follow Owner-confirmed plan B, aligned with Desktop's
 * three-tier receipt grammar:
 *   accepted  -> one check        (Station accepted, no device receipt yet)
 *   delivered -> two checks       (a device acknowledged delivery)
 *   read      -> brand-pine checks (strongest receipt fact)
 */

export type MessageVerdictRawState = MessagingMessageProjection['state'];

export type MessageVerdictKind =
  | 'queued'
  | 'sending'
  | 'retrying'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'terminal';

export type MessageVerdictGlyph =
  | 'clock'
  | 'spinner'
  | 'retry-spinner'
  | 'check'
  | 'double-check'
  | 'alert-circle'
  | 'alert-triangle';

export type MessageVerdictTone =
  | 'neutral'
  | 'sending'
  | 'retry'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'terminal';

export type MessageVerdictStripKind = 'retry' | 'failed' | 'terminal';

export interface VerdictReasonDescriptor {
  /** Flat i18n key, e.g. `chat.social.messageArea.stateReasonNetwork`. */
  readonly key: string;
  readonly params?: Readonly<Record<string, string>>;
}

export interface MessageVerdict {
  readonly state: string | undefined;
  readonly kind: MessageVerdictKind;
  readonly glyph: MessageVerdictGlyph;
  readonly tone: MessageVerdictTone;
  /**
   * Short footer label key. `null` for receipt states that render icon-only
   * (the aria label still names the state).
   */
  readonly footerLabelKey: string | null;
  readonly footerLabelParams?: Readonly<Record<string, string | number>>;
  /** Accessible name key for the footer status. */
  readonly ariaLabelKey: string;
  readonly ariaLabelParams?: Readonly<Record<string, string | number>>;
  /** Attached strip below the bubble; null for positive/neutral states. */
  readonly strip: MessageVerdictStripKind | null;
  /** `failed` is recoverable via a solid manual resend. */
  readonly retryable: boolean;
  /** `terminal` is a durable terminal fact (no automatic retry). */
  readonly terminal: boolean;
  /** Normalised attempt count used by the `{{count}}` interpolation (>= 1). */
  readonly attemptCount: number;
  readonly nextAttemptAtUnixMs: number | null;
  readonly lastErrorCode: string | null;
  /** Human reason descriptor; raw code stays out of visible copy. */
  readonly reason: VerdictReasonDescriptor | null;
}

export interface MessageVerdictFacts {
  /** Canonical projection state. */
  readonly state?: string;
  /** SocialMessage carries the raw lifecycle under `messagingState`. */
  readonly messagingState?: string;
  readonly attemptCount?: number;
  readonly nextAttemptAtUnixMs?: number;
  readonly lastErrorCode?: string;
}

const REASON_PREFIX = 'chat.social.messageArea.stateReason';

/**
 * Map a typed transport error code to the shared Desktop-aligned reason
 * locale key. Unknown codes keep the raw code only via the `{{code}}`
 * interpolation of the unknown-reason key, which itself is only surfaced in
 * the collapsed technical details / title, never as the primary copy.
 */
export function describeVerdictReasonCode(
  code: string | undefined | null,
): VerdictReasonDescriptor | null {
  const normalized = code?.trim();
  if (!normalized) return null;
  if (normalized === 'http_429') {
    return { key: `${REASON_PREFIX}RateLimited` };
  }
  if (
    normalized === 'station_unavailable'
    || normalized === 'session_revoked'
    || normalized === 'no_route'
    || normalized === 'stale_route'
    || normalized === 'cancelled'
    || normalized === 'overloaded'
  ) {
    return { key: `${REASON_PREFIX}StationUnavailable` };
  }
  if (
    normalized === 'network'
    || normalized === 'network_timeout'
    || normalized === 'http_408'
    || normalized === 'invalid_response'
    || normalized.startsWith('http_5')
  ) {
    return { key: `${REASON_PREFIX}Network` };
  }
  if (normalized === 'prepare_failed') {
    return { key: `${REASON_PREFIX}PrepareFailed` };
  }
  if (normalized === 'unsupported_wire_version') {
    return { key: `${REASON_PREFIX}UnsupportedWireVersion` };
  }
  if (normalized.startsWith('stale_')) {
    return { key: `${REASON_PREFIX}StalePlan` };
  }
  return { key: `${REASON_PREFIX}Unknown`, params: { code: normalized } };
}

/** Positive attempt ordinal for copy; a missing/zero count reads as attempt 1. */
export function verdictAttemptOrdinal(attemptCount: number | undefined | null): number {
  if (typeof attemptCount !== 'number' || !Number.isFinite(attemptCount)) return 1;
  return Math.max(1, Math.floor(attemptCount));
}

function positiveTimestamp(value: number | undefined | null): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

/**
 * Build the full verdict view model from durable projection facts. Unknown
 * / missing states fail safe into the in-flight `sending` presentation rather
 * than fabricating a receipt or failure.
 */
export function messageVerdict(facts: MessageVerdictFacts): MessageVerdict {
  const state = facts.state ?? facts.messagingState;
  const attemptCount = verdictAttemptOrdinal(facts.attemptCount);
  const nextAttemptAtUnixMs = positiveTimestamp(facts.nextAttemptAtUnixMs);
  const lastErrorCode = facts.lastErrorCode?.trim() || null;
  const reason = describeVerdictReasonCode(lastErrorCode);

  const base = {
    state,
    attemptCount,
    nextAttemptAtUnixMs,
    lastErrorCode,
    reason,
  };

  switch (state) {
    case 'draft':
    case 'pending':
    case 'prepared':
      return {
        ...base,
        kind: 'queued',
        glyph: 'clock',
        tone: 'neutral',
        footerLabelKey: 'mobile.chat.verdictQueued',
        ariaLabelKey: 'mobile.chat.verdictQueued',
        strip: null,
        retryable: false,
        terminal: false,
      };
    case 'retry_wait':
      return {
        ...base,
        kind: 'retrying',
        glyph: 'retry-spinner',
        tone: 'retry',
        footerLabelKey: 'mobile.chat.verdictRetryingCount',
        footerLabelParams: { count: attemptCount },
        ariaLabelKey: 'mobile.chat.verdictRetryingCount',
        ariaLabelParams: { count: attemptCount },
        strip: 'retry',
        retryable: false,
        terminal: false,
      };
    case 'submitted':
      return {
        ...base,
        kind: 'sending',
        glyph: 'spinner',
        tone: 'sending',
        footerLabelKey: 'mobile.chat.verdictSending',
        ariaLabelKey: 'mobile.chat.verdictSending',
        strip: null,
        retryable: false,
        terminal: false,
      };
    case 'accepted':
      return {
        ...base,
        kind: 'sent',
        glyph: 'check',
        tone: 'sent',
        footerLabelKey: null,
        ariaLabelKey: 'mobile.chat.statusSent',
        strip: null,
        retryable: false,
        terminal: false,
      };
    case 'delivered':
      return {
        ...base,
        kind: 'delivered',
        glyph: 'double-check',
        tone: 'delivered',
        footerLabelKey: null,
        ariaLabelKey: 'mobile.chat.statusDelivered',
        strip: null,
        retryable: false,
        terminal: false,
      };
    case 'read':
      return {
        ...base,
        kind: 'read',
        glyph: 'double-check',
        tone: 'read',
        footerLabelKey: null,
        ariaLabelKey: 'mobile.chat.statusRead',
        strip: null,
        retryable: false,
        terminal: false,
      };
    case 'failed':
      return {
        ...base,
        kind: 'failed',
        glyph: 'alert-circle',
        tone: 'failed',
        footerLabelKey: 'mobile.chat.commandFailedNoRetry',
        ariaLabelKey: 'mobile.chat.commandFailedNoRetry',
        strip: 'failed',
        retryable: true,
        terminal: false,
      };
    case 'terminal':
      return {
        ...base,
        kind: 'terminal',
        glyph: 'alert-triangle',
        tone: 'terminal',
        footerLabelKey: 'mobile.chat.commandFailedNoRetry',
        ariaLabelKey: 'mobile.chat.verdictTerminalTitle',
        strip: 'terminal',
        retryable: true,
        terminal: true,
      };
    default:
      return {
        ...base,
        kind: 'sending',
        glyph: 'spinner',
        tone: 'sending',
        footerLabelKey: 'mobile.chat.verdictSending',
        ariaLabelKey: 'mobile.chat.verdictSending',
        strip: null,
        retryable: false,
        terminal: false,
      };
  }
}

/** Clock time for the footer / next-attempt line (24h HH:MM style). */
export function formatVerdictClockTime(unixMs: number, locale?: string): string {
  if (!Number.isFinite(unixMs) || unixMs <= 0) return '';
  return new Date(unixMs).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** Raw technical detail block for the collapsed diagnostics disclosure. */
export function buildVerdictTechnicalDetail(verdict: MessageVerdict): string {
  const lines = [`state=${verdict.state ?? 'unknown'}`];
  lines.push(`attemptCount=${verdict.attemptCount}`);
  if (verdict.nextAttemptAtUnixMs !== null) {
    lines.push(`nextAttemptAtUnixMs=${verdict.nextAttemptAtUnixMs}`);
  }
  if (verdict.lastErrorCode) {
    lines.push(`lastErrorCode=${verdict.lastErrorCode}`);
  }
  return lines.join('\n');
}
