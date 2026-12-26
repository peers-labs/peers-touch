import { describe, expect, it } from 'vitest';

import { parseAppletInfo } from './schema';

const SHA256 = `sha256:${'a'.repeat(64)}`;

function webSpaManifest(desktopLoad: unknown, overrides: Record<string, unknown> = {}) {
  return {
    id: 'station-dashboard-spa',
    name: 'Dashboard SPA',
    version: '1.0.0',
    description: 'Embedded station dashboard',
    author: 'Peers Touch',
    permissions: ['ui.setHeader'],
    targets: ['desktop', 'web'],
    entries: { lynx: 'main.lynx.bundle' },
    load: {
      desktop: desktopLoad,
      web: { type: 'lynx-web', entry: 'main.lynx.bundle' },
    },
    bridge: { protocol: 'peers-touch.applet.bridge', version: '1.0.0' },
    services: [],
    skills: [],
    integrity: { algorithm: 'sha256', files: { 'main.lynx.bundle': SHA256 } },
    ...overrides,
  };
}

describe('desktop web-spa manifest parsing', () => {
  it('accepts an https web-spa desktop entry and preserves the type', () => {
    const result = parseAppletInfo(
      webSpaManifest({ type: 'web-spa', entry: 'https://station.example.com/dashboard/' }),
      'test.json',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.load.desktop).toEqual({
      type: 'web-spa',
      entry: 'https://station.example.com/dashboard/',
    });
  });

  it('accepts trusted intranet http entries', () => {
    const result = parseAppletInfo(
      webSpaManifest({ type: 'web-spa', entry: 'http://192.168.1.20:18080/dashboard/' }),
      'test.json',
    );
    expect(result.ok).toBe(true);
  });

  it.each([
    ['file:///etc/passwd'],
    ['javascript:alert(1)'],
    ['http://station.example.com/dashboard/'],
    ['http://8.8.8.8/'],
  ])('rejects unsafe web-spa entry %s', (entry) => {
    const result = parseAppletInfo(webSpaManifest({ type: 'web-spa', entry }), 'test.json');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.some((issue) => issue.includes('https URL') || issue.includes('intranet'))).toBe(true);
  });

  it('rejects unknown desktop load types while naming the allowed types', () => {
    const result = parseAppletInfo(
      webSpaManifest({ type: 'iframe', entry: 'index.html' }),
      'test.json',
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.some((issue) => issue.includes('lynx-web') && issue.includes('web-spa'))).toBe(true);
  });

  it('keeps lynx-web desktop entries working', () => {
    const manifest = webSpaManifest({ type: 'lynx-web', entry: 'main.lynx.bundle' }, {
      targets: ['desktop'],
      load: { desktop: { type: 'lynx-web', entry: 'main.lynx.bundle' } },
    });
    const result = parseAppletInfo(manifest, 'test.json');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.load.desktop?.type).toBe('lynx-web');
  });
});
