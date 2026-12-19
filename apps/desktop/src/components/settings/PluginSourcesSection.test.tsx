import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import {
  AddSourceForm,
  isOfficialLocator,
  OFFICIAL_SOURCE_ID,
  PluginSourcesSection,
  validateLocatorFormat,
} from './PluginSourcesSection';

function renderSection(element: ReactElement) {
  return renderToStaticMarkup(<UIProvider>{element}</UIProvider>);
}

describe('PluginSourcesSection contract', () => {
  it('shares the stable official source id with the Rust kernel', () => {
    // Must stay aligned with OFFICIAL_SOURCE_ID in install/mod.rs.
    expect(OFFICIAL_SOURCE_ID).toBe('peers-plugins');
  });

  it('starts with the add form collapsed behind a header toggle', () => {
    const html = renderSection(<PluginSourcesSection api={{} as never} />);
    expect(html).toContain('data-pt-sources');
    expect(html).toContain('data-pt-source-add-toggle');
    expect(html).toContain('settings.extensions.sourcesTitle');
    // The form (and its name field) is not rendered until toggled open. Match
    // the form marker exactly so the toggle attribute is not a false positive.
    expect(html).not.toContain('data-pt-source-add="true"');
    expect(html).not.toContain('data-pt-source-id');
    expect(html).not.toContain('data-pt-source-name');
  });

  it('renders the compact add form with only name and locator', () => {
    const html = renderSection(
      <AddSourceForm busy={false} onSubmit={vi.fn()} />,
    );
    expect(html).toContain('data-pt-source-add="true"');
    expect(html).toContain('data-pt-source-name');
    expect(html).toContain('data-pt-source-locator');
    expect(html).toContain('data-pt-source-add-submit');
    // The redundant id field and manual kind selector are gone; the kind hint
    // is an auto-detection readout, not a control.
    expect(html).not.toContain('data-pt-source-id');
    expect(html).not.toContain('<select');
    expect(html).toContain('data-pt-source-kind-hint');
  });

  it('accepts an injected api without invoking it during SSR', () => {
    const listSources = vi.fn();
    const html = renderSection(
      <PluginSourcesSection api={{ listSources } as never} />,
    );
    expect(html).toContain('data-pt-source-add-toggle');
    expect(listSources).not.toHaveBeenCalled();
  });

  it('recognises every transport spelling of the pinned tap but rejects lookalikes', () => {
    for (const locator of [
      'https://github.com/peers-labs/peers-plugins.git',
      'https://github.com/peers-labs/peers-plugins/',
      'ssh://git@github.com/peers-labs/peers-plugins.git',
      'git@github.com:peers-labs/peers-plugins.git',
    ]) {
      expect(isOfficialLocator(locator)).toBe(true);
    }
    for (const locator of [
      'https://evil.example/peers-plugins.git',
      'git@evil.example:peers-labs/peers-plugins.git',
      'git@github.com:evil-org/peers-plugins.git',
      '/tmp/peers-plugins',
    ]) {
      expect(isOfficialLocator(locator)).toBe(false);
    }
  });

  it('validates locator shape before submit', () => {
    expect(validateLocatorFormat('')).toBe('required');
    expect(validateLocatorFormat('   ')).toBe('required');
    for (const ok of [
      'https://github.com/o/r.git',
      'ssh://git@github.com/o/r',
      'git@github.com:o/r.git',
      '/srv/taps/team',
      '/path/with space/tap',
      'C:\\taps\\team',
    ]) {
      expect(validateLocatorFormat(ok)).toBeNull();
    }
    for (const bad of [
      'https://example.com/o/r\n--upload-pack=x',
      'https:///missing-host',
      'git@host:',
      'git@:path',
    ]) {
      expect(validateLocatorFormat(bad)).toBe('malformed');
    }
  });
});
