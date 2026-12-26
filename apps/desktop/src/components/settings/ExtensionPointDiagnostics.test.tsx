import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { ExtensionPointDiagnostics } from './ExtensionPointDiagnostics';
import { PageContextProvider, type PageContextValue } from '../../kernel/PageContext';
import {
  contributionsFromB0Package,
  globalExtensionRegistry,
  loadAppletPackage,
} from '../../extensibility/registry';

// Settings chrome may read navigation context; SSR only renders, so a stub is
// sufficient because this diagnostic never invokes navigation.
const pageContextValue = {
  router: {},
  navigation: { navigateTo: vi.fn() },
} as unknown as PageContextValue;

function renderDiagnostics(): string {
  return renderToStaticMarkup(
    <UIProvider>
      <PageContextProvider value={pageContextValue}>
        <ExtensionPointDiagnostics />
      </PageContextProvider>
    </UIProvider>,
  );
}

const r1Manifest = {
  schema: 'peers.plugin/v1',
  id: 'peers.commit-changelog',
  type: 'skill',
  name: 'Commit Changelog',
  version: '0.1.0',
  description: 'Turn commits into a user-facing changelog.',
};

const r1SkillMarkdown = `---
name: commit-changelog
description: 把提交整理成更新日志。
---
`;

describe('ExtensionPointDiagnostics EP seam', () => {
  beforeEach(() => {
    globalExtensionRegistry.clear();
  });
  afterEach(() => {
    globalExtensionRegistry.clear();
  });

  it('renders the empty state before any contribution', () => {
    const html = renderDiagnostics();
    expect(html).toContain('settings.extensions.emptyCommands');
    expect(html).toContain('data-pt-extension-group="ep-commands"');
  });

  it('keeps the raw registry inside the collapsed diagnostic disclosure', () => {
    const html = renderDiagnostics();
    expect(html).toContain('data-ep-diagnostics-toggle="true"');
    expect(html).toContain('data-ep-diagnostics="0"');
  });

  it('shows a B0 skill contribution after the loader registers it, with no host edit', () => {
    const loaded = contributionsFromB0Package(r1Manifest, {
      skillMarkdown: r1SkillMarkdown,
      trust: 'L0-official',
    });
    for (const contribution of loaded.contributions) {
      globalExtensionRegistry.register(contribution);
    }

    const html = renderDiagnostics();
    expect(html).toContain('data-pt-extension-contribution="peers.commit-changelog/command.commit-changelog"');
    expect(html).toContain('Commit Changelog');
    expect(html).toContain('peers.commit-changelog');
    expect(html).toContain('L0-official');
    expect(html).toContain('B0-content');
  });

  it('removes the contribution after plugin uninstall (unregisterPlugin)', () => {
    const loaded = contributionsFromB0Package(r1Manifest, { skillMarkdown: r1SkillMarkdown });
    const disposers = loaded.contributions.map((c) => globalExtensionRegistry.register(c));
    expect(renderDiagnostics()).toContain('Commit Changelog');

    // Uninstall symmetry: the kernel/host removes every contribution of the plugin.
    const removed = globalExtensionRegistry.unregisterPlugin('peers.commit-changelog');
    expect(removed).toBe(1);
    for (const disposer of disposers) disposer.dispose();

    const html = renderDiagnostics();
    expect(html).not.toContain('data-pt-extension-contribution=');
    expect(html).toContain('settings.extensions.emptyCommands');
  });

  it('renders a third-party settings-section contribution', () => {
    globalExtensionRegistry.register({
      id: 'thirdparty.notes/section.main',
      ep: 'ep.settings.section',
      pluginId: 'thirdparty.notes',
      pluginVersion: '0.3.0',
      name: 'notes-main',
      title: 'Notes',
      description: 'Third-party notes settings',
      order: 10,
      binding: 'B0-content',
      trust: 'L2-community',
      placement: 'settings',
    });

    const html = renderDiagnostics();
    expect(html).toContain('data-pt-extension-contribution="thirdparty.notes/section.main"');
    expect(html).toContain('Third-party notes settings');
  });

  it('maps and renders a B1 applet surface from aligned plugin/applet manifests (R0)', () => {
    const loaded = loadAppletPackage(
      {
        schema: 'peers.plugin/v1',
        id: 'peers.hello',
        type: 'applet',
        name: 'Hello',
        version: '0.1.0',
      },
      {
        id: 'peers.hello',
        name: 'Hello',
        version: '0.1.0',
        targets: ['desktop', 'android', 'ios'],
        entries: { lynx: 'main.lynx.bundle' },
        permissions: ['app.getContext', 'storage.get', 'storage.set'],
      },
      { trust: 'L0-official' },
    );
    for (const contribution of loaded.contributions) globalExtensionRegistry.register(contribution);

    const html = renderDiagnostics();
    expect(html).toContain('data-pt-extension-contribution="peers.hello/surface.main"');
    expect(html).toContain('Hello');
    expect(html).toContain('B1-sandboxed-ui');
    expect(html).toContain('data-pt-extension-group="ep-surfaces"');
  });
});
