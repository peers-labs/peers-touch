// @ts-nocheck -- Vitest is supplied by the repository test runner.

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { UIProvider } from '@peers-touch/ui';
import { describe, expect, it, vi } from 'vitest';

const translations: Record<string, string> = {
  'moments.publicFeed.writerRequired':
    'Publish public posts from the authorized writing device. This device can still read posts.',
  'mobile.moments.unavailable.title': 'Moments unavailable',
  'mobile.moments.unavailable.writerTitle': 'Read-only on this device',
  'mobile.moments.unavailable.description': 'The moments service cannot be reached right now.',
  'mobile.moments.unavailable.retry': 'Try again',
  'mobile.moments.feed.error': 'Failed to load feed',
  'mobile.moments.feed.errorHint': 'Something went wrong while loading moments. Please try again.',
  'mobile.moments.feed.retry': 'Retry',
  'mobile.moments.feed.refreshing': 'Refreshing...',
  'mobile.errors.networkUnavailable': 'Network unavailable. Check your connection and try again.',
  'mobile.errors.requestFailed': 'Request failed. Please try again.',
  'mobile.errors.timeout': 'The request timed out. Please try again.',
};

vi.mock('../../app/mobileI18n', () => ({
  useMobileI18n: () => ({ t: (key: string) => translations[key] ?? key }),
}));

import {
  MomentsFeedError,
  MomentsUnavailable,
  isWriterRequiredReason,
  resolveMomentErrorText,
} from './MomentsFeedStates';

const t = (key: string) => translations[key] ?? key;

describe('resolveMomentErrorText', () => {
  it('translates gateway i18n keys such as writerRequired', () => {
    expect(resolveMomentErrorText(t, 'moments.publicFeed.writerRequired'))
      .toContain('authorized writing device');
  });

  it('never paints a raw machine code', () => {
    expect(resolveMomentErrorText(t, 'FEED_WRITER_NOT_AUTHORIZED'))
      .toBe(translations['mobile.moments.feed.errorHint']);
  });

  it('falls back to a human hint for an unknown dotted key', () => {
    expect(resolveMomentErrorText(t, 'moments.some.unknown.key'))
      .toBe(translations['mobile.moments.feed.errorHint']);
  });

  it('keeps human-readable messages and empty-input fallback', () => {
    expect(resolveMomentErrorText(t, 'Network request failed')).toBe('Network request failed');
    expect(resolveMomentErrorText(t, '')).toBe(translations['mobile.moments.feed.errorHint']);
    expect(resolveMomentErrorText(t, undefined, 'mobile.moments.unavailable.description'))
      .toBe(translations['mobile.moments.unavailable.description']);
  });

  it('collapses native transport operation keys to generic network copy', () => {
    expect(
      resolveMomentErrorText(t, 'mobile.stationTransport.network.moments_timeline'),
    ).toBe(translations['mobile.errors.networkUnavailable']);
    expect(
      resolveMomentErrorText(
        t,
        'GET /api/v1/social/friend-requests: mobile.stationTransport.network.social_friend_requests_list (GATEWAY_ERROR)',
      ),
    ).toBe(translations['mobile.errors.networkUnavailable']);
    expect(
      resolveMomentErrorText(t, 'mobile.stationTransport.deadline.moments_timeline'),
    ).toBe(translations['mobile.errors.timeout']);
  });

  it('detects the writer-required reason variant', () => {
    expect(isWriterRequiredReason('moments.publicFeed.writerRequired')).toBe(true);
    expect(isWriterRequiredReason('FEED_DEVICE_REQUIRED')).toBe(false);
  });
});

describe('Moments state markup', () => {
  it('renders the writer-required state with a localized title and no raw key', () => {
    const markup = renderToStaticMarkup(
      React.createElement(
        UIProvider,
        null,
        React.createElement(MomentsUnavailable, {
          reason: 'moments.publicFeed.writerRequired',
          onRetry: () => undefined,
        }),
      ),
    );

    expect(markup).toContain('Read-only on this device');
    expect(markup).toContain('authorized writing device');
    expect(markup).not.toContain('moments.publicFeed.writerRequired');
    expect(markup).toContain('data-reason-kind="writer-required"');
    expect(markup).toContain('moments-state__icon');
  });

  it('renders feed errors without leaking a native code', () => {
    const markup = renderToStaticMarkup(
      React.createElement(
        UIProvider,
        null,
        React.createElement(MomentsFeedError, {
          message: 'FEED_PROJECTION_TAMPERED',
          onRetry: () => undefined,
        }),
      ),
    );

    expect(markup).toContain('Failed to load feed');
    expect(markup).toContain('Something went wrong while loading moments');
    expect(markup).not.toContain('FEED_PROJECTION_TAMPERED');
  });

  it('localizes the raw moments_timeline transport key and never paints it', () => {
    const markup = renderToStaticMarkup(
      React.createElement(
        UIProvider,
        null,
        React.createElement(MomentsUnavailable, {
          reason: 'mobile.stationTransport.network.moments_timeline',
          onRetry: () => undefined,
        }),
      ),
    );

    expect(markup).toContain('Network unavailable. Check your connection');
    expect(markup).not.toContain('stationTransport.network');
    expect(markup).not.toContain('moments_timeline');
  });
});
