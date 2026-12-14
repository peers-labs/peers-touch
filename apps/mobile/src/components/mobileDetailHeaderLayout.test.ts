import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Regression guard for the pushed-detail header defect: the scroll container
// owns the safe-area top inset, but WKWebView pins a sticky top:0 header at the
// content edge *inside* that padding, leaving the safe strip as scroll-through
// space. The first card then splits and slides above the bar. The cover pseudo
// must extend the opaque bar through that strip, and the opaque bar must not
// carry the backdrop blur that jitters during momentum scrolling.
const styles = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

describe('mobile detail header safe-area cover', () => {
  it('extends the sticky detail bar through the safe-area strip', () => {
    const cover = styles.match(
      /\.mobile-detail-page \.page-header::before\s*\{([\s\S]*?)\}/,
    );
    expect(cover).not.toBeNull();
    const body = cover![1];
    expect(body).toContain('content: ""');
    expect(body).toContain('position: absolute');
    expect(body).toMatch(/top:\s*calc\(-1 \* var\(--safe-area-top\)\)/);
    expect(body).toMatch(/height:\s*var\(--safe-area-top\)/);
    expect(body).toContain('background-color: inherit');
  });

  it('removes the no-op backdrop blur from opaque detail bars', () => {
    const rule = styles.match(
      /\.mobile-detail-page \.page-header\s*\{([\s\S]*?)\}/,
    );
    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/backdrop-filter:\s*none/);
    expect(rule![1]).toMatch(/-webkit-backdrop-filter:\s*none/);
  });

  it('keeps the shared bar sticky for the single-scroll-container layout', () => {
    const base = styles.match(/\.page-header\s*\{([\s\S]*?)\}/);
    expect(base).not.toBeNull();
    expect(base![1]).toMatch(/position:\s*sticky/);
    expect(base![1]).toMatch(/top:\s*0/);
  });
});
