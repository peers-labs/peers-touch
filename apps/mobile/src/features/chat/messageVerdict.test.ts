import { describe, expect, it } from 'vitest';

import {
  buildVerdictTechnicalDetail,
  describeVerdictReasonCode,
  formatVerdictClockTime,
  messageVerdict,
  verdictAttemptOrdinal,
} from './messageVerdict';

const ALL_STATES = [
  'draft',
  'pending',
  'prepared',
  'retry_wait',
  'submitted',
  'accepted',
  'delivered',
  'read',
  'failed',
  'terminal',
] as const;

describe('messageVerdict state mapping (all ten projection states)', () => {
  it.each([
    ['draft', 'queued', 'clock', 'neutral', null],
    ['pending', 'queued', 'clock', 'neutral', null],
    ['prepared', 'queued', 'clock', 'neutral', null],
    ['retry_wait', 'retrying', 'retry-spinner', 'retry', 'retry'],
    ['submitted', 'sending', 'spinner', 'sending', null],
    ['accepted', 'sent', 'check', 'sent', null],
    ['delivered', 'delivered', 'double-check', 'delivered', null],
    ['read', 'read', 'double-check', 'read', null],
    ['failed', 'failed', 'alert-circle', 'failed', 'failed'],
    ['terminal', 'terminal', 'alert-triangle', 'terminal', 'terminal'],
  ])('maps %s to kind=%s glyph=%s tone=%s strip=%s', (
    state,
    kind,
    glyph,
    tone,
    strip,
  ) => {
    const verdict = messageVerdict({ state });
    expect(verdict.kind).toBe(kind);
    expect(verdict.glyph).toBe(glyph);
    expect(verdict.tone).toBe(tone);
    expect(verdict.strip).toBe(strip);
  });

  it('covers every canonical state exactly once', () => {
    for (const state of ALL_STATES) {
      expect(messageVerdict({ state }).state).toBe(state);
    }
    expect(ALL_STATES).toHaveLength(10);
  });

  it('uses plan-B receipt grammar: accepted single, delivered/read double', () => {
    expect(messageVerdict({ state: 'accepted' }).glyph).toBe('check');
    expect(messageVerdict({ state: 'delivered' }).glyph).toBe('double-check');
    expect(messageVerdict({ state: 'read' }).glyph).toBe('double-check');
    expect(messageVerdict({ state: 'read' }).tone).toBe('read');
  });

  it('keeps the three positive receipts icon-only with aria copy', () => {
    expect(messageVerdict({ state: 'accepted' }).footerLabelKey).toBeNull();
    expect(messageVerdict({ state: 'delivered' }).footerLabelKey).toBeNull();
    expect(messageVerdict({ state: 'read' }).footerLabelKey).toBeNull();
    expect(messageVerdict({ state: 'accepted' }).ariaLabelKey).toBe('mobile.chat.statusSent');
    expect(messageVerdict({ state: 'delivered' }).ariaLabelKey).toBe('mobile.chat.statusDelivered');
    expect(messageVerdict({ state: 'read' }).ariaLabelKey).toBe('mobile.chat.statusRead');
  });

  it('exposes footer copy keys for queued/sending/retry/failure states', () => {
    expect(messageVerdict({ state: 'draft' }).footerLabelKey).toBe('mobile.chat.verdictQueued');
    expect(messageVerdict({ state: 'pending' }).footerLabelKey).toBe('mobile.chat.verdictQueued');
    expect(messageVerdict({ state: 'prepared' }).footerLabelKey).toBe('mobile.chat.verdictQueued');
    expect(messageVerdict({ state: 'submitted' }).footerLabelKey).toBe('mobile.chat.verdictSending');
    expect(messageVerdict({ state: 'retry_wait' }).footerLabelKey)
      .toBe('mobile.chat.verdictRetryingCount');
    expect(messageVerdict({ state: 'failed' }).footerLabelKey)
      .toBe('mobile.chat.commandFailedNoRetry');
    expect(messageVerdict({ state: 'terminal' }).footerLabelKey)
      .toBe('mobile.chat.commandFailedNoRetry');
  });

  it('marks failed retryable but terminal as terminal with manual retry still allowed', () => {
    const failed = messageVerdict({ state: 'failed' });
    const terminal = messageVerdict({ state: 'terminal' });
    expect(failed.retryable).toBe(true);
    expect(failed.terminal).toBe(false);
    expect(terminal.retryable).toBe(true);
    expect(terminal.terminal).toBe(true);
  });

  it('does not offer the strip resend semantics for retry_wait (auto retry in flight)', () => {
    const retry = messageVerdict({ state: 'retry_wait' });
    expect(retry.strip).toBe('retry');
    expect(retry.retryable).toBe(false);
    expect(retry.terminal).toBe(false);
  });

  it('fails safe to in-flight sending for missing or unknown states', () => {
    expect(messageVerdict({}).kind).toBe('sending');
    expect(messageVerdict({ state: 'unexpected_future_state' }).kind).toBe('sending');
    expect(messageVerdict({ messagingState: 'accepted' }).glyph).toBe('check');
  });
});

describe('verdict attempt interpolation', () => {
  it('normalises attempt ordinals to at least 1', () => {
    expect(verdictAttemptOrdinal(2)).toBe(2);
    expect(verdictAttemptOrdinal(0)).toBe(1);
    expect(verdictAttemptOrdinal(undefined)).toBe(1);
    expect(verdictAttemptOrdinal(null)).toBe(1);
    expect(verdictAttemptOrdinal(Number.NaN)).toBe(1);
    expect(verdictAttemptOrdinal(3.9)).toBe(3);
  });

  it('threads the attempt count into the retry footer/aria params', () => {
    const verdict = messageVerdict({ state: 'retry_wait', attemptCount: 2 });
    expect(verdict.attemptCount).toBe(2);
    expect(verdict.footerLabelParams).toEqual({ count: 2 });
    expect(verdict.ariaLabelParams).toEqual({ count: 2 });
  });

  it('falls back to the first attempt when count is 0 or absent', () => {
    expect(messageVerdict({ state: 'retry_wait', attemptCount: 0 }).footerLabelParams)
      .toEqual({ count: 1 });
    expect(messageVerdict({ state: 'retry_wait' }).footerLabelParams)
      .toEqual({ count: 1 });
  });

  it('carries the next attempt timestamp only when positive', () => {
    expect(messageVerdict({ state: 'retry_wait', nextAttemptAtUnixMs: 1_765_966_920_000 })
      .nextAttemptAtUnixMs).toBe(1_765_966_920_000);
    expect(messageVerdict({ state: 'retry_wait', nextAttemptAtUnixMs: 0 })
      .nextAttemptAtUnixMs).toBeNull();
    expect(messageVerdict({ state: 'retry_wait' }).nextAttemptAtUnixMs).toBeNull();
  });
});

describe('verdict reason codes', () => {
  it.each([
    ['http_429', 'chat.social.messageArea.stateReasonRateLimited'],
    ['station_unavailable', 'chat.social.messageArea.stateReasonStationUnavailable'],
    ['session_revoked', 'chat.social.messageArea.stateReasonStationUnavailable'],
    ['no_route', 'chat.social.messageArea.stateReasonStationUnavailable'],
    ['stale_route', 'chat.social.messageArea.stateReasonStationUnavailable'],
    ['cancelled', 'chat.social.messageArea.stateReasonStationUnavailable'],
    ['overloaded', 'chat.social.messageArea.stateReasonStationUnavailable'],
    ['network', 'chat.social.messageArea.stateReasonNetwork'],
    ['network_timeout', 'chat.social.messageArea.stateReasonNetwork'],
    ['http_408', 'chat.social.messageArea.stateReasonNetwork'],
    ['invalid_response', 'chat.social.messageArea.stateReasonNetwork'],
    ['http_500', 'chat.social.messageArea.stateReasonNetwork'],
    ['http_503', 'chat.social.messageArea.stateReasonNetwork'],
    ['prepare_failed', 'chat.social.messageArea.stateReasonPrepareFailed'],
    ['unsupported_wire_version', 'chat.social.messageArea.stateReasonUnsupportedWireVersion'],
    ['stale_route_plan', 'chat.social.messageArea.stateReasonStalePlan'],
  ])('maps %s to %s', (code, key) => {
    expect(describeVerdictReasonCode(code)?.key).toBe(key);
  });

  it('maps unknown codes to the parameterised unknown key', () => {
    const reason = describeVerdictReasonCode('some_new_code');
    expect(reason).toEqual({
      key: 'chat.social.messageArea.stateReasonUnknown',
      params: { code: 'some_new_code' },
    });
  });

  it('returns no reason for empty / blank codes (not the raw code)', () => {
    expect(describeVerdictReasonCode(undefined)).toBeNull();
    expect(describeVerdictReasonCode('')).toBeNull();
    expect(describeVerdictReasonCode('   ')).toBeNull();
  });

  it('exposes the reason descriptor on failed verdicts and trims blank codes', () => {
    const verdict = messageVerdict({ state: 'failed', lastErrorCode: '  network  ' });
    expect(verdict.lastErrorCode).toBe('network');
    expect(verdict.reason?.key).toBe('chat.social.messageArea.stateReasonNetwork');
  });

  it('keeps the raw code only in the technical detail block', () => {
    const verdict = messageVerdict({
      state: 'terminal',
      attemptCount: 3,
      nextAttemptAtUnixMs: 1_765_966_920_000,
      lastErrorCode: 'unsupported_wire_version',
    });
    const detail = buildVerdictTechnicalDetail(verdict);
    expect(detail).toContain('state=terminal');
    expect(detail).toContain('attemptCount=3');
    expect(detail).toContain('nextAttemptAtUnixMs=1765966920000');
    expect(detail).toContain('lastErrorCode=unsupported_wire_version');
  });
});

describe('verdict time formatting', () => {
  it('formats positive epoch millis as 24h HH:MM and ignores invalid values', () => {
    const epoch = new Date(2026, 11, 17, 18, 42).getTime();
    expect(formatVerdictClockTime(epoch, 'en')).toMatch(/^\d{2}:\d{2}$/);
    expect(formatVerdictClockTime(epoch, 'zh-CN')).toMatch(/^\d{2}:\d{2}$/);
    expect(formatVerdictClockTime(0)).toBe('');
    expect(formatVerdictClockTime(Number.NaN)).toBe('');
  });
});
