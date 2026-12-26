// Source-contract: chrome zones separate by material, never by an opaque
// vertical hairline. This is north-star frame grammar #2 — "Chrome 分区靠材质，
// 不靠发丝线"; a border between chrome columns reads as a backend tile frame.
// Since the 2026-12-26 continuity decision (prototype-parity), rail-adjacent
// directory columns share the continuous L1 frame base transparently and the
// level-3 reading field stays white; inner wells keep their own materials.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const chatCss = readFileSync(new URL('../ui/chat.css', import.meta.url), 'utf8');
const northstarCss = readFileSync(new URL('../ui/northstar.css', import.meta.url), 'utf8');
const globalCss = readFileSync(new URL('../index.css', import.meta.url), 'utf8');
// The settings scroll lane moved into the composite SettingsScrollSurface;
// .sc-settings__scroll survives only as a legacy alias on that element.
const settingsScrollCss = readFileSync(
  new URL('../../../../packages/ui/composite/src/settings/settings-scroll.css', import.meta.url),
  'utf8',
);

function rule(stylesheet: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return stylesheet.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

describe('settings scroll lanes share one fixed right boundary', () => {
  it('skins the global scrollbar with a transparent track (no grey gutter box)', () => {
    expect(globalCss).toMatch(/::-webkit-scrollbar-track\s*\{[^}]*background:\s*transparent/);
    expect(globalCss).toMatch(/::-webkit-scrollbar-corner\s*\{[^}]*background:\s*transparent/);
  });

  it('reserves a stable gutter on the settings scroll containers', () => {
    // The single outer settings pane owns the page scrollbar lane; the capped
    // provider picker keeps its own in-well lane. Nested split-pane locking was
    // removed when every tab became one Federation single-scroll column.
    const northstarScrollers = [
      '.sc-settings__sidebar',
      '.sc-provider-menu__list',
    ];
    for (const selector of northstarScrollers) {
      expect(rule(northstarCss, selector)).toContain('scrollbar-gutter: stable');
    }
    // The single outer settings pane is the composite scroll surface; its
    // canonical rule is .ptc-settings-scroll (the element also carries the
    // legacy .sc-settings__scroll alias).
    expect(rule(settingsScrollCss, '.ptc-settings-scroll')).toContain(
      'scrollbar-gutter: stable',
    );
  });

  it('no longer carries the retired split-pane scroll-lock rule', () => {
    expect(northstarCss).not.toContain("data-scroll-lock='true'");
    expect(rule(northstarCss, '.sc-provider-detail')).not.toContain(
      'scrollbar-gutter: stable',
    );
  });
});

describe('rail-adjacent chrome columns share the continuous frame base without a vertical hairline', () => {
  // 2026-12-26 continuity decision (prototype-parity): the rail-adjacent
  // directory columns (chat sessions, settings sidebar) are transparent over
  // the L1 frame base; white reading/content fields and selected-row washes
  // carry the tonal step. Inner wells below keep their own materials.
  // Match the actual declaration (`border-right:`), not the word in comments.
  const noVerticalHairline = (body: string) =>
    expect(body).not.toMatch(/border-right\s*:/);

  it('makes the chat session column continuous with the frame base, no border-right', () => {
    const sessions = rule(chatCss, '.sc-sessions');
    expect(sessions).toContain('background: transparent');
    noVerticalHairline(sessions);
  });

  it('makes the settings sidebar continuous with the frame base, no border-right', () => {
    const sidebar = rule(northstarCss, '.sc-settings__sidebar');
    expect(sidebar).toContain('background: transparent');
    noVerticalHairline(sidebar);
  });

  it('paints the provider menu subtle with no border-right', () => {
    const menu = rule(northstarCss, '.sc-provider-layout__menu');
    expect(menu).toContain('background: var(--pt-subtle)');
    noVerticalHairline(menu);
  });

  it('paints the create-group contacts column subtle with no border-right', () => {
    const contacts = rule(chatCss, '.sc-create-group__contacts');
    expect(contacts).toContain('background: var(--pt-subtle)');
    noVerticalHairline(contacts);
  });
});

describe('level-3 content fields keep their accepted reading and group materials', () => {
  it('keeps the conversation on the reading material', () => {
    expect(rule(chatCss, '.sc-conversation')).toContain(
      'background: var(--pt-reading)',
    );
  });

  it('keeps the single settings scroll field on the reading material', () => {
    // The outer pane is the only level-3 surface; the stacked provider detail
    // is transparent so it reads on that same field instead of painting a
    // second nested field.
    expect(rule(settingsScrollCss, '.ptc-settings-scroll')).toContain(
      'background: var(--pt-reading)',
    );
    expect(rule(northstarCss, '.sc-provider-layout__detail')).toContain(
      'background: transparent',
    );
  });

  it('keeps settings groups white and provider insets subtle', () => {
    expect(rule(northstarCss, '.sc-settings-card')).toContain(
      'background: var(--pt-surface)',
    );
    expect(rule(northstarCss, '.sc-provider-card')).toContain(
      'background: var(--pt-subtle)',
    );
  });
});
