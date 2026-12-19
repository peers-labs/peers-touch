// Source-contract: conversation chrome geometry vs the north-star prototype —
// the compact chat header band (48px, baseline title, 34px ghost actions) and
// the composer tool cluster (1px rhythm, 34px circles, recording danger wash).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const chatCss = readFileSync(new URL('../../ui/chat.css', import.meta.url), 'utf8');

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return chatCss.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`))?.[0] ?? '';
}

describe('conversation header (north-star .sk-chat-head parity)', () => {
  it('uses a slim 48px band with a small 6/20 inset and the faint column hairline', () => {
    const head = rule('.sc-chat-head');
    expect(head).toContain('min-height: 48px');
    expect(head).toContain('padding: 6px 20px');
    expect(head).toContain('border-bottom: 1px solid var(--pt-column-hairline)');
  });

  it('places title + annotation on one baseline row at 15.5px', () => {
    const name = rule('.sc-chat-head-name');
    expect(name).toContain('align-items: baseline');
    // The title is the <strong class="sc-chat-head__title"> inside the name
    // row; the selector was tightened to the BEM class while keeping the same
    // typographic contract.
    const title = rule('.sc-chat-head__title');
    expect(title).toContain('font-size: 15.5px');
    expect(title).toContain('font-weight: 650');
    expect(title).toContain('flex-shrink: 1');
    const messageArea = readFileSync(
      new URL('./ChatMessageArea.tsx', import.meta.url), 'utf8',
    );
    expect(messageArea).toContain('<strong className="sc-chat-head__title">');
  });

  it('renders the three ghost actions at 34px / r8 with 6px rhythm', () => {
    const actions = rule('.sc-chat-head-actions');
    expect(actions).toContain('gap: 6px');
    // The action cluster hugs the right window edge 8px closer than the
    // header's 20px inset, per the manual right-shift adjustment.
    expect(actions).toContain('margin-right: -8px');
    const action = rule('.sc-chat-head-actions .sc-head-action');
    expect(action).toContain('width: 34px');
    expect(action).toContain('height: 34px');
    expect(action).toContain('min-height: 34px');
    expect(action).toContain('border-radius: 8px');
    expect(rule('.sc-chat-head-actions .sc-head-action:hover')).toContain(
      'background: color-mix(in srgb, var(--pt-text) 7%, transparent)',
    );
    expect(rule('.sc-chat-head-actions .sc-head-action[aria-expanded=\'true\']')).toContain(
      'background: color-mix(in srgb, var(--pt-primary) 10%, transparent)',
    );
  });
});

describe('composer tool cluster (north-star .sk-composer-tools parity)', () => {
  it('spaces tools at 1px and keeps 34px squircle quiet targets', () => {
    // Match the standalone rule, not the `.sc-composer__row .sc-composer__tools`
    // positioning block that appears earlier in the stylesheet.
    const toolsRule = chatCss.match(
      /(?:^|\})\s*\.sc-composer__tools\s*\{([^}]*)\}/,
    )?.[1] ?? '';
    expect(toolsRule).toContain('gap: 1px');
    const tool = rule('.sc-composer__tool.pt-button');
    expect(tool).toContain('width: 34px');
    expect(tool).toContain('height: 34px');
    // UI identity: icon tiles are rounded squares (r8), never pure circles.
    expect(tool).toContain('border-radius: 8px');
  });

  it('marks the recording tool with the danger glyph on a 10% danger wash', () => {
    const recording = rule('.sc-composer__tool.is-recording.pt-button');
    expect(recording).toContain('color: var(--pt-danger)');
    expect(recording).toContain(
      'background: color-mix(in srgb, var(--pt-danger) 10%, transparent)',
    );
  });
});
