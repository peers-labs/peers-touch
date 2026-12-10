// Source-contract for the Agent composer footer (ChatInput). During a
// streaming turn the model picker shares one row with the turn-direction and
// queue actions; the footer must own a cramp-safe flex geometry in CSS so the
// quiet borderless controls can never paint over each other again.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const chatInput = readFileSync(new URL('./ChatInput.tsx', import.meta.url), 'utf8');
const modelSelect = readFileSync(new URL('./ModelSelect.tsx', import.meta.url), 'utf8');
const composerModelPicker = readFileSync(
  new URL('./composer/ComposerModelPicker.tsx', import.meta.url),
  'utf8',
);
const northstarCss = readFileSync(new URL('../ui/northstar.css', import.meta.url), 'utf8');

function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

describe('Agent composer footer collision contract', () => {
  it('structures the footer into owned left/model/action class regions', () => {
    expect(chatInput).toContain('className="sc-agent-composer__footer"');
    expect(chatInput).toContain('className="sc-agent-composer__footer-left"');
    expect(chatInput).toContain('className="sc-agent-composer__footer-model"');
    expect(chatInput).toContain('className="sc-agent-composer__footer-actions"');
    // The old inline spacer and inline model wrapper must not return.
    expect(chatInput).not.toContain('<div style={{ flex: 1, minWidth: 8 }} />');
    expect(chatInput).not.toContain("minWidth: 0, display: 'flex', justifyContent: 'flex-end'");
  });

  it('gives the footer a wrapping flex contract with a shrinkable model track', () => {
    const footer = rule(northstarCss, '.sc-agent-composer__footer');
    expect(footer).toContain('display: flex');
    expect(footer).toContain('flex-wrap: wrap');

    const left = rule(northstarCss, '.sc-agent-composer__footer-left');
    expect(left).toContain('flex: 0 0 auto');
    expect(left).toContain('min-width: 0');

    const model = rule(northstarCss, '.sc-agent-composer__footer-model');
    expect(model).toContain('flex: 1 1 220px');
    expect(model).toContain('min-width: 0');

    const actions = rule(northstarCss, '.sc-agent-composer__footer-actions');
    expect(actions).toContain('flex: 0 0 auto');
    expect(actions).toContain('min-width: 0');
  });

  it('ellipsizes the rich model label inside the settings trigger', () => {
    const name = rule(northstarCss, '.sc-model-select-name');
    expect(name).toContain('min-width: 0');
    expect(name).toContain('overflow: hidden');
    expect(name).toContain('text-overflow: ellipsis');
    expect(name).toContain('white-space: nowrap');

    const vision = rule(northstarCss, '.sc-model-select-vision');
    expect(vision).toContain('flex: 0 0 auto');
  });

  it('labels the Station empty-id CLI default sentinel instead of duplicating the group header', () => {
    expect(modelSelect).toContain('provider.modelSelect.cliAccountDefault');
    expect(composerModelPicker).toContain('chat.model.cliAccountDefault');
    // The contract option must remain projected (saving modelId="").
    expect(modelSelect).not.toContain('if (!m.id) continue;');
    expect(composerModelPicker).not.toContain('model.enabled && model.id');
  });
});
