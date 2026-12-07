// Carry the three original Desktop Recovery assertions to their shared owner.
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const directory = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(directory, 'recovery.css'), 'utf8');
const source = readFileSync(join(directory, 'RecoverySurface.tsx'), 'utf8');
function ruleFor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`))?.[0] ?? '';
}
describe('original Recovery phrase geometry at the shared owner', () => {
  it('renders all words in one quiet four-column Desktop tile', () => {
    const rule = ruleFor('.ptc-recovery-words');
    expect(rule).toContain('grid-template-columns: repeat(4, minmax(0, 1fr))');
    expect(rule).toContain('gap: 6px 14px');
    expect(rule).toContain('padding: 12px');
    expect(rule).toContain('border-radius: 12px');
    expect(rule).toContain('background: var(--pt-subtle)');
    expect(rule).not.toContain('border:');
  });
  it('keeps plain baseline mono words and the original index type scale', () => {
    const word = ruleFor('.ptc-recovery-words li');
    expect(word).toContain('align-items: baseline');
    expect(word).not.toContain('background: var(--pt-surface)');
    expect(word).not.toContain('border: 1px solid');
    expect(word).toContain('font: 12.5px/1.6 var(--pt-mono, monospace)');
    expect(word).toContain('color: var(--pt-text)');
    const index = ruleFor('.ptc-recovery-word-index');
    expect(index).toContain('font-size: 10px');
    expect(index).toContain('min-width: 16px');
    expect(index).toContain('text-align: right');
  });
  it('retains the actual phrase display and public reveal and copy actions', () => {
    expect(source).toContain('data-recovery-phrase');
    expect(source).toMatch(/actionId="recovery-reveal"/);
    expect(source).toMatch(/actionId="recovery-copy-phrase"/);
  });
});
