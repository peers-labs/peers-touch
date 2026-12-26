import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  new URL('./EntryScreen.tsx', import.meta.url),
  'utf8',
);
const styles = readFileSync(
  new URL('../../styles.css', import.meta.url),
  'utf8',
);

describe('Mobile Entry surface inventory contracts', () => {
  it('exposes the handshake launch state as an observable product surface', () => {
    expect(source).toContain('{handshake && !gate?.decision ? (');
    expect(source).toContain(
      'data-product-surface="entry.station-handshake"',
    );
  });

  it('exposes scan as a quiet peers-ui IconButton whose touch target is primitive-owned', () => {
    // The IconButton primitive enforces the comfortable touch size on coarse
    // pointers (packages/ui styles.css pointer:coarse rule), so the entry
    // surface no longer carries a 44px app-class override.
    expect(source).toContain('actionId="entry.scan"');
    expect(source).toContain('iconId="scan-line"');
    expect(source).toContain('emphasis="quiet"');
    expect(source).not.toContain('entry-scan-button');
  });

  it('lets a single auth action size to its label instead of clipping it', () => {
    expect(styles).toContain('.auth-actions:has(button:only-child)');
  });

  it('uses primitive-owned comfortable geometry for the change-station action', () => {
    expect(source).toMatch(/actionId="entry\.change-station"[\s\S]*?density="comfortable"/);
    expect(styles).not.toMatch(/\.entry-change-station\s*\{/);
  });

  it('leaves keyboard viewport handling outside the Entry renderer', () => {
    // Keep host-side experiments isolated from an Entry-side correction.
    expect(source).not.toContain('useViewportPanLock');
    expect(source).not.toContain('KeyboardAvoidanceContainer');
    expect(source).not.toContain('scrollIntoView');
    expect(source).not.toContain('visualViewport');
  });

  it('auto-provisions the dev Profile Station once on a clean registry', () => {
    expect(source).toContain('resolveDevDefaultStationUrl');
    expect(source).toContain('devStationAttempted');
    expect(source).toContain('void onAddStation(devDefaultStation)');
  });

  it('keeps the brand outside the scrollable entry form', () => {
    // Layout ownership does not prove which pixels move during a keyboard transition.
    const brandHeader = source.match(/<header className="launch-brand">[\s\S]*?<\/header>/)?.[0];
    expect(brandHeader).toContain('className="launch-brand-logo"');
    expect(source).toMatch(/<\/header>\s*<div className="launch-form-scroll">/);
    expect(styles).toMatch(
      /\.launch-screen\s*\{[^}]*position:\s*fixed[^}]*top:\s*0[^}]*left:\s*0/s,
    );
    expect(styles).toMatch(/\.launch-content\s*\{[^}]*overflow:\s*hidden/s);
    expect(styles).toMatch(/\.launch-form-scroll\s*\{[^}]*overflow-y:\s*auto/s);
  });
});
