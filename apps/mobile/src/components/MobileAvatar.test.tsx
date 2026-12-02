// @ts-nocheck -- Vitest is supplied by the repository test runner.

import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const asset = vi.hoisted(() => ({ source: '', src: '' as string | null }));
vi.mock('../runtimes/avatarAssetRuntime', () => ({
  useAvatarAsset: () => asset,
}));

import { MobileAvatar, mobileUserAvatarFallbackColor } from './MobileAvatar';

describe('MobileAvatar', () => {
  beforeEach(() => {
    asset.source = '';
    asset.src = '';
  });

  it('is the shared rounded-square user identity primitive', () => {
    const markup = renderToStaticMarkup(
      <MobileAvatar identityKey="ptid:bob" name="Bob" size={28} />,
    );

    expect(markup).toContain('pt-avatar');
    expect(markup).toContain('mobile-user-avatar');
    expect(markup).toContain('width:28px');
    expect(markup).toContain('height:28px');
    expect(markup).toContain('border-radius:8px');
    expect(markup).toContain('aria-label="Bob"');
  });

  it('keeps fallback color stable for the same canonical identity', () => {
    expect(mobileUserAvatarFallbackColor('ptid:bob')).toBe(
      mobileUserAvatarFallbackColor('ptid:bob'),
    );
    expect(mobileUserAvatarFallbackColor('ptid:bob')).not.toBe(
      mobileUserAvatarFallbackColor('ptid:alice'),
    );
  });

  it('renders the authenticated asset bytes instead of its Station locator', () => {
    asset.source = 'http://station.test/sub-oss/file?key=avatar.png';
    asset.src = 'data:image/png;base64,cGljdHVyZQ==';
    const markup = renderToStaticMarkup(
      <MobileAvatar identityKey="ptid:alice" name="Alice" src="/sub-oss/file?key=avatar.png" />,
    );
    expect(markup).toContain(`src="${asset.src}"`);
    expect(markup).not.toContain('station.test');
    expect(markup).toContain('alt="Alice"');
  });

  it('keeps the identity fallback while no renderable asset is available', () => {
    asset.source = 'http://station.test/sub-oss/file?key=avatar.png';
    asset.src = null;
    const markup = renderToStaticMarkup(
      <MobileAvatar identityKey="ptid:alice" name="Alice" src="/sub-oss/file?key=avatar.png" />,
    );
    expect(markup).not.toContain('<img');
    expect(markup).not.toContain('station.test');
    expect(markup).toContain('aria-label="Alice"');
    expect(markup).toContain('>A</span>');
  });
});
