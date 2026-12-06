// Reset danger-zone contract. Recovery behavior is verified at its shared owner.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const northstarCss = readFileSync(
  new URL('../ui/northstar.css', import.meta.url),
  'utf8',
);
const settingsPageSource = readFileSync(
  new URL('./SettingsPage.tsx', import.meta.url),
  'utf8',
);

function ruleFor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return northstarCss.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`))?.[0] ?? '';
}

describe('reset danger zone (north-star .sk-danger-zone parity)', () => {
  it('renders a vertical card with the 30% danger hairline, not a horizontal wash row', () => {
    const zoneRule = ruleFor('.sc-danger');
    expect(zoneRule).toContain('flex-direction: column');
    expect(zoneRule).toContain('align-items: flex-start');
    expect(zoneRule).toContain('padding: 14px 16px');
    expect(zoneRule).toContain('border-radius: 8px');
    expect(zoneRule).toContain(
      'border: 1px solid color-mix(in srgb, var(--pt-danger) 30%, transparent)',
    );
    // The old full-strength border + danger wash backing must be gone.
    expect(zoneRule).not.toContain('border: 1px solid var(--pt-danger)');
    expect(zoneRule).not.toContain('background: color-mix(in srgb, var(--pt-danger) 8%');
  });

  it('uses the prototype title/description header type scale', () => {
    const titleRule = ruleFor('.sc-danger__title');
    expect(titleRule).toContain('font-size: 14.5px');
    expect(titleRule).toContain('font-weight: 650');
    expect(titleRule).toContain('color: var(--pt-danger)');
    const descRule = ruleFor('.sc-danger__desc');
    expect(descRule).toContain('font-size: 12px');
    expect(descRule).toContain('color: var(--pt-muted)');
  });

  it('places one solid 34px danger button under the header', () => {
    const buttonRule = ruleFor('.sc-danger__button.pt-button');
    expect(buttonRule).toContain('height: 34px');
    expect(buttonRule).toContain('padding: 0 14px');
    expect(buttonRule).toContain('border-radius: 10px');
    expect(settingsPageSource).toMatch(
      /<section className="sc-danger"[\s\S]*?actionId="danger-reset-onboarding"[\s\S]*?tone="danger"[\s\S]*?emphasis="primary"/,
    );
  });
});
