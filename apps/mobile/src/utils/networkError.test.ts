// @ts-nocheck -- Vitest is supplied by the repository test runner.

import { describe, expect, it } from 'vitest';

import { SocialApiError } from '../features/social/socialTypes';
import {
  isSyntheticGatewayCode,
  resolveTransportErrorText,
  transportErrorLocaleKey,
} from './networkError';

const translations: Record<string, string> = {
  'mobile.errors.networkUnavailable': 'Network unavailable.',
  'mobile.errors.timeout': 'Request timed out.',
  'mobile.errors.requestFailed': 'Request failed.',
  'mobile.auth.errorGeneric': 'Something went wrong.',
};

const t = (key: string) => translations[key] ?? key;

describe('transportErrorLocaleKey', () => {
  it('maps the Rust network key with an operation id to the network copy', () => {
    expect(
      transportErrorLocaleKey('mobile.stationTransport.network.moments_timeline'),
    ).toBe('mobile.errors.networkUnavailable');
    expect(
      transportErrorLocaleKey(
        'mobile.stationTransport.network.social_friend_requests_list',
      ),
    ).toBe('mobile.errors.networkUnavailable');
  });

  it('maps deadline/timeout keys and HTTP 408/504 to the timeout copy', () => {
    expect(
      transportErrorLocaleKey('mobile.stationTransport.deadline.moments_timeline'),
    ).toBe('mobile.errors.timeout');
    expect(
      transportErrorLocaleKey('mobile.stationTransport.http.504.moments_timeline'),
    ).toBe('mobile.errors.timeout');
    expect(
      transportErrorLocaleKey('mobile.stationTransport.http_504.moments_timeline'),
    ).toBe('mobile.errors.timeout');
  });

  it('maps other station transport/internal keys to the generic failure', () => {
    expect(
      transportErrorLocaleKey('mobile.stationTransport.input.limit_invalid'),
    ).toBe('mobile.errors.requestFailed');
    expect(
      transportErrorLocaleKey('mobile.stationTransport.http.500.moments_timeline'),
    ).toBe('mobile.errors.requestFailed');
  });

  it('recognizes the prefixed gateway diagnostic and synthetic codes', () => {
    const prefixed =
      'GET /api/v1/social/friend-requests: mobile.stationTransport.network.social_friend_requests_list';
    expect(transportErrorLocaleKey(prefixed)).toBe(
      'mobile.errors.networkUnavailable',
    );
    expect(
      transportErrorLocaleKey(
        'GET /api/v1/social/timeline: upstream reset (GATEWAY_ERROR)',
      ),
    ).toBe('mobile.errors.requestFailed');
    expect(
      transportErrorLocaleKey('POST /x: request timed out (GATEWAY_TRANSPORT_ERROR)'),
    ).toBe('mobile.errors.timeout');
  });

  it('reads the clean reason from a SocialApiError context', () => {
    const error = new SocialApiError({
      method: 'GET',
      path: '/api/v1/social/friend-requests',
      code: 'GATEWAY_ERROR',
      message: 'mobile.stationTransport.network.social_friend_requests_list',
    });
    expect(transportErrorLocaleKey(error)).toBe(
      'mobile.errors.networkUnavailable',
    );
  });

  it('leaves ordinary human-readable messages untouched', () => {
    expect(transportErrorLocaleKey('Network request failed')).toBeNull();
    expect(transportErrorLocaleKey('')).toBeNull();
    expect(transportErrorLocaleKey(null)).toBeNull();
    expect(transportErrorLocaleKey('moments.publicFeed.writerRequired')).toBeNull();
  });

  it('identifies synthetic gateway codes', () => {
    expect(isSyntheticGatewayCode('GATEWAY_ERROR')).toBe(true);
    expect(isSyntheticGatewayCode('GATEWAY_TRANSPORT_ERROR')).toBe(true);
    expect(isSyntheticGatewayCode('BUSINESS_42')).toBe(false);
    expect(isSyntheticGatewayCode(undefined)).toBe(false);
  });
});

describe('resolveTransportErrorText', () => {
  it('returns localized generic copy for transport keys', () => {
    expect(
      resolveTransportErrorText(
        t,
        'mobile.stationTransport.network.moments_timeline',
      ),
    ).toBe('Network unavailable.');
  });

  it('returns null for non-transport values so callers keep their path', () => {
    expect(resolveTransportErrorText(t, 'Network request failed')).toBeNull();
  });

  it('falls back to the supplied fallback key when the generic key is missing', () => {
    const fallbackT = (key: string) => {
      if (key === 'mobile.errors.requestFailed') return key;
      if (key === 'mobile.moments.unavailable.description') return 'Moments cannot be reached.';
      return translations[key] ?? key;
    };
    expect(
      resolveTransportErrorText(
        fallbackT,
        'mobile.stationTransport.input.limit_invalid',
        'mobile.moments.unavailable.description',
      ),
    ).toBe('Moments cannot be reached.');
  });
});
