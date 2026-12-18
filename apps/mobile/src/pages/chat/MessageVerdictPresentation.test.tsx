import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { messageVerdict } from '../../features/chat/messageVerdict';
import { MessageBubbleFooter, MessageVerdictStrip } from './ChatMessagePresentation';

vi.mock('../../app/mobileI18n', () => ({
  useMobileI18n: () => ({
    language: 'en',
    t: (key: string, params?: Record<string, string | number>) =>
      params ? `${key}|${JSON.stringify(params)}` : key,
  }),
}));

function footerHtml(state: string, facts: Record<string, unknown> = {}) {
  const verdict = messageVerdict({ state, ...facts });
  return renderToStaticMarkup(
    <MessageBubbleFooter timeLabel="18:42" verdict={verdict} />,
  );
}

function stripHtml(state: string, resendable = true, facts: Record<string, unknown> = {}) {
  const verdict = messageVerdict({ state, ...facts });
  return renderToStaticMarkup(
    <MessageVerdictStrip verdict={verdict} resendable={resendable} onRetry={() => undefined} />,
  );
}

describe('MessageBubbleFooter markup', () => {
  it.each([
    'draft', 'pending', 'prepared', 'retry_wait', 'submitted',
    'accepted', 'delivered', 'read', 'failed', 'terminal',
  ])('renders the fixed footer for %s with an inline svg', (state) => {
    const html = footerHtml(state);
    expect(html).toContain('message-bubble-foot');
    expect(html).toContain(`data-verdict-state="${state}"`);
    expect(html).toContain('<svg');
    expect(html).toContain('message-bubble-foot__time">18:42');
  });

  it('threads the attempt count into the retry label', () => {
    const html = footerHtml('retry_wait', { attemptCount: 2 });
    expect(html).toContain('mobile.chat.verdictRetryingCount');
    expect(html).toContain('count&quot;:2');
  });

  it('gives read an accessible label and the brand tone class', () => {
    const html = footerHtml('read');
    expect(html).toContain('is-read');
    expect(html).toContain('role="img"');
    expect(html).toContain('mobile.chat.statusRead');
  });
});

describe('MessageVerdictStrip markup', () => {
  it('renders the amber retry strip with next-time interpolation and no button', () => {
    const html = stripHtml('retry_wait', true, {
      attemptCount: 2,
      nextAttemptAtUnixMs: new Date(2026, 11, 17, 18, 42).getTime(),
      lastErrorCode: 'network_timeout',
    });
    expect(html).toContain('message-verdict-strip is-retry');
    expect(html).toContain('role="status"');
    expect(html).toContain('mobile.chat.verdictRetryNext');
    expect(html).toContain('message-verdict-debug');
    expect(html).toContain('network_timeout');
    expect(html).not.toContain('message-verdict-resend');
  });

  it('renders failed with a solid resend and alert role', () => {
    const html = stripHtml('failed');
    expect(html).toContain('message-verdict-strip is-failed');
    expect(html).toContain('role="alert"');
    expect(html).toContain('message-verdict-resend is-solid');
    expect(html).toContain('data-verdict-resend');
    expect(html).toContain('mobile.chat.verdictRetryableTag');
  });

  it('renders terminal with an outline resend and the no-auto-retry hint', () => {
    const html = stripHtml('terminal');
    expect(html).toContain('message-verdict-strip is-terminal');
    expect(html).toContain('message-verdict-resend is-outline');
    expect(html).toContain('mobile.chat.verdictTerminalTag');
    expect(html).toContain('mobile.chat.verdictTerminalHint');
    expect(html).toContain('mobile.chat.verdictTerminalTitle');
  });

  it('hides the resend button when the message is not resendable (attachments)', () => {
    const html = stripHtml('failed', false);
    expect(html).not.toContain('message-verdict-resend');
  });
});
