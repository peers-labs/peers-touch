import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Extensions settings must compose the peers-ui primitives, not hand-roll
 * control chrome. This mirrors channels/channelControls.test.ts and is the
 * machine-enforced half of the UI-identity rule (docs/client/common/ui-identity
 * /components.md §7): native controls and hand-painted error text are rejected
 * in the normal `vitest` run, not only under the opt-in primitive-layer guard.
 */
const read = (file: string) =>
  readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');

const sources = read('PluginSourcesSection.tsx');
const installed = read('ExtensionsInstalledPanel.tsx');

describe('Extensions settings primitive conformance', () => {
  it('uses Field/TextField instead of native inputs in the source form', () => {
    expect(sources).not.toMatch(/<input/);
    expect(sources).not.toMatch(/<textarea/);
    expect(sources).not.toMatch(/<select/);
    expect(sources).toMatch(
      /import\s*\{[^}]*\bTextField\b[^}]*\}\s*from '@peers-touch\/ui'/,
    );
    expect(sources).toMatch(/\bField\s+label=/);
  });

  it('renders status and errors through the shared Alert primitive', () => {
    expect(sources).toMatch(/\bAlert\b/);
    expect(installed).toMatch(
      /import\s*\{[^}]*\bAlert\b[^}]*\}\s*from '@peers-touch\/ui'/,
    );
    // No hand-painted danger paragraphs (the canonical Alert owns color/icon).
    expect(installed).not.toMatch(/#b42318/i);
    expect(sources).not.toMatch(/#b42318/i);
  });

  it('does not render a contradictory global empty line or a persistent result card', () => {
    // The official tap owns its own card; the old bare "No plugin sources yet"
    // line belonged to the operator-sources list but read as a global statement
    // next to the official card / restore confirmation.
    expect(sources).not.toContain('data-pt-sources-empty');
    expect(sources).not.toContain('sourcesEmpty');
    // Action results route through the single window feedback stack instead of
    // a section-local persistent notice Alert. Field-level form errors still
    // use Alert (covered by the primitive test above).
    expect(sources).toMatch(/useScopedFeedback/);
    expect(sources).not.toMatch(/setNotice/);
    expect(sources).not.toContain('data-pt-sources-notice');
    // Restoring the pinned tap is self-evident from the card returning; it must
    // not emit a success toast/card that contradicts the empty state.
    expect(sources).not.toContain('sourcesOfficialRestored');
  });
});
