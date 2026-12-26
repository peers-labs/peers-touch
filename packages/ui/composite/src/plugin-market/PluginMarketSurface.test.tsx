/**
 * PluginMarketSurface behavior + port-contract tests.
 *
 * No @testing-library: react-dom/client act() mount, mirroring
 * GlobalSearchSurface.test.tsx. Covers view routing, locked action hooks,
 * install confirmation/intent timing, uninstall data choice and the external
 * rail open request. Also enforces the composite hard boundary (no forbidden
 * runtime/seed/icon-library imports in the promoted directory).
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { UIProvider } from '@peers-touch/ui';
import { PluginMarketSurface } from './PluginMarketSurface';
import { createPluginMarketTranslate } from './plugin-market.copy';
import type { PluginMarketModel, PluginMarketIntents, MarketPluginRow } from './plugin-market.types';

const t = createPluginMarketTranslate();

function plugin(overrides: Partial<MarketPluginRow> = {}): MarketPluginRow {
  return {
    id: 'peers.hello',
    name: 'Hello',
    tagline: 'Minimal app',
    version: '0.1.0',
    author: 'Peers Touch',
    official: true,
    category: 'applet',
    group: '示例',
    mark: { label: 'H', hue: 152 },
    permissions: [{ id: 'storage', label: 'Local storage' }],
    details: {
      summary: 'Summary',
      requirements: ['Req'],
      installSteps: ['Step'],
      network: { required: false, detail: 'Offline' },
      security: ['Security'],
    },
    ...overrides,
  };
}

const agent = plugin({
  id: 'peers.agent',
  name: 'Agent Kit',
  category: 'agent',
  mark: { label: 'A', hue: 262 },
  composition: { components: [{ kind: 'skill', id: 's1', title: 'Skill', detail: 'd' }] },
});

const makeModel = (overrides: Partial<PluginMarketModel> = {}): PluginMarketModel => ({
  spec: { name: 'Plugin Market', version: '0.1.0', author: 'Peers', tagline: 'tag', searchPlaceholder: 'Search' },
  sources: [{ id: 'peers-plugins', name: 'peers-plugins', url: 'https://example.com', kind: 'official', trusted: true, logo: { label: '店', hue: 152 } }],
  defaultSourceId: 'peers-plugins',
  catalog: { status: 'ready', plugins: [plugin(), agent] },
  installed: {},
  launcher: {
    applets: [{ id: 'peers.hello', name: 'Hello', tagline: 'Minimal app', mark: { label: 'H', hue: 152 }, official: true, version: '0.1.0', category: 'applet' }],
    agents: [],
  },
  appRuntime: { 'peers.hello': { count: 3, pinned: false } },
  openRequest: null,
  ...overrides,
});

function makeIntents(): PluginMarketIntents {
  return {
    onBrowseMarket: vi.fn(),
    onOpenAgentHome: vi.fn(),
    onOpenApp: vi.fn(),
    onCloseApp: vi.fn(),
    onBackToApps: vi.fn(),
    onSourceChange: vi.fn(),
    onRetryCatalog: vi.fn(),
    onInstall: vi.fn(async () => undefined),
    onUninstall: vi.fn(),
    onAddSource: vi.fn(async () => ({ ok: true as const, source: makeModel().sources[0] })),
    onAddSourceInSettings: undefined,
    onReorderLauncher: vi.fn(),
    onIncrementAppCount: vi.fn(),
    onTogglePin: vi.fn(),
    onSystemFullscreenChange: vi.fn(),
  };
}

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root?.unmount(); });
  root = undefined;
  container.remove();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function render(model: PluginMarketModel = makeModel(), intents: PluginMarketIntents = makeIntents()) {
  act(() => {
    root!.render(<UIProvider><PluginMarketSurface model={model} intents={intents} t={t} /></UIProvider>);
  });
  return { model, intents };
}

function click(selector: string, scope: ParentNode = document) {
  const el = scope.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  act(() => { el.click(); });
  return el;
}

describe('PluginMarketSurface — navigation and locked hooks', () => {
  it('renders the apps home with the add action and launcher tile hooks', () => {
    render();
    expect(document.querySelector('[data-action-id="apps.add"]')).not.toBeNull();
    expect(document.querySelector('[data-action-id="apps.open.peers.hello"]')).not.toBeNull();
    expect(document.querySelector('[data-action-id="apps.remove.peers.hello"]')).not.toBeNull();
    expect(document.querySelector('.pm-launch-tile[data-id="peers.hello"]')).not.toBeNull();
  });

  it('marks the apps bar as a deep drag region only for native chrome', () => {
    render();
    expect(document.querySelector('.pm-apps-bar')?.getAttribute('data-tauri-drag-region')).toBeNull();

    act(() => {
      root!.render(
        <UIProvider>
          <PluginMarketSurface model={makeModel()} intents={makeIntents()} t={t} nativeChrome />
        </UIProvider>,
      );
    });
    expect(document.querySelector('.pm-apps-bar')?.getAttribute('data-tauri-drag-region')).toBe('deep');
  });

  it('moves to the market view and exposes back/source/search hooks', () => {
    render();
    click('[data-action-id="apps.add"]');
    expect(document.querySelector('[data-action-id="market.back-apps"]')).not.toBeNull();
    expect(document.querySelector('[data-action-id="market.about"]')).not.toBeNull();
    expect(document.querySelector('[data-action-id="market.source.switch"]')).not.toBeNull();
    // jsdom reports zero width -> the search slot collapses to its icon tile.
    expect(document.querySelector('[data-action-id="market.search.expand"]')).not.toBeNull();
    expect(document.querySelector('[data-action-id="market.install.peers.hello"]')).not.toBeNull();
    expect(document.querySelector('[data-action-id="market.info.peers.hello"]')).not.toBeNull();
  });

  it('filters the grid by the Agent segment and exposes composition chips', () => {
    render();
    click('[data-action-id="apps.add"]');
    // The market kind Segmented renders segment.applet / segment.agent.
    click('[data-action-id="segment.agent"]');
    expect(document.querySelector('[data-action-id="market.install.peers.agent"]')).not.toBeNull();
    expect(document.querySelector('[data-action-id="market.install.peers.hello"]')).toBeNull();
    expect(document.querySelector('.pm-comp-chip-skill')).not.toBeNull();
  });

  it('opens the catalog error state and retries through the intent', () => {
    const intents = makeIntents();
    render(makeModel({ catalog: { status: 'error', plugins: [] } }), intents);
    click('[data-action-id="apps.add"]');
    expect(document.querySelector('[data-action-id="market.retry"]')).not.toBeNull();
    click('[data-action-id="market.retry"]');
    expect(intents.onRetryCatalog).toHaveBeenCalledTimes(1);
  });
});

describe('PluginMarketSurface — install flow', () => {
  it('confirms then reports install through the intent', async () => {
    vi.useFakeTimers();
    const intents = makeIntents();
    render(makeModel(), intents);
    click('[data-action-id="apps.add"]');
    click('[data-action-id="market.install.peers.hello"]');
    expect(document.querySelector('[data-action-id="market.confirm.accept"]')).not.toBeNull();
    await act(async () => {
      document.querySelector<HTMLElement>('[data-action-id="market.confirm.accept"]')!.click();
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(intents.onInstall).toHaveBeenCalledTimes(1);
    expect((intents.onInstall as ReturnType<typeof vi.fn>).mock.calls[0][0].id).toBe('peers.hello');
    vi.useRealTimers();
  });

  it('renders download progress as a non-flow overlay so the card never grows', async () => {
    vi.useFakeTimers();
    const intents = makeIntents();
    render(makeModel(), intents);
    click('[data-action-id="apps.add"]');
    click('[data-action-id="market.install.peers.hello"]');
    await act(async () => {
      document.querySelector<HTMLElement>('[data-action-id="market.confirm.accept"]')!.click();
      await Promise.resolve();
    });
    expect(document.querySelector('.pm-progress-overlay')).not.toBeNull();
    // The old in-flow progress track (which inserted a row and stretched cards)
    // must be gone; only the absolute overlay bar remains.
    expect(document.querySelector('.pm-card .pm-progress')).toBeNull();
    expect(document.querySelector('.pm-progress-bar')).not.toBeNull();
    vi.useRealTimers();
  });
});

describe('PluginMarketSurface — installed state actions', () => {
  it('shows Open without an uninstall action for non-removable built-ins', () => {
    const intents = makeIntents();
    const model = makeModel({
      installed: {
        'peers.hello': { version: '0.1.0', installedAt: 1, builtin: true, removable: false },
      },
    });
    render(model, intents);
    click('[data-action-id="apps.add"]');
    expect(document.querySelector('[data-action-id="market.open.peers.hello"]')).not.toBeNull();
    expect(document.querySelector('[data-action-id="market.uninstall.peers.hello"]')).toBeNull();
    expect(document.querySelector('[data-action-id="market.install.peers.hello"]')).toBeNull();
  });

  it('shows uninstall + Open for ordinary installed plugins', () => {
    const model = makeModel({
      installed: { 'peers.hello': { version: '0.1.0', installedAt: 1 } },
    });
    render(model);
    click('[data-action-id="apps.add"]');
    expect(document.querySelector('[data-action-id="market.open.peers.hello"]')).not.toBeNull();
    expect(document.querySelector('[data-action-id="market.uninstall.peers.hello"]')).not.toBeNull();
  });
});

describe('PluginMarketSurface — uninstall data choice', () => {
  it('opens the retention dialog and emits deleteData=false by default', () => {
    const intents = makeIntents();
    render(makeModel(), intents);
    click('[data-action-id="apps.remove.peers.hello"]');
    expect(document.querySelector('[data-action-id="apps.uninstall.confirm"]')).not.toBeNull();
    click('[data-action-id="apps.uninstall.confirm"]');
    expect(intents.onUninstall).toHaveBeenCalledWith('peers.hello', { deleteData: false });
  });

  it('emits deleteData=true when the delete radio is chosen', () => {
    const intents = makeIntents();
    render(makeModel(), intents);
    click('[data-action-id="apps.remove.peers.hello"]');
    const radios = document.querySelectorAll<HTMLInputElement>('input[name="pm-uninstall-data"]');
    expect(radios.length).toBe(2);
    act(() => { radios[1].click(); });
    click('[data-action-id="apps.uninstall.confirm"]');
    expect(intents.onUninstall).toHaveBeenCalledWith('peers.hello', { deleteData: true });
  });
});

describe('PluginMarketSurface — rail open request', () => {
  it('opens the app runtime view from an external openRequest nonce', () => {
    const intents = makeIntents();
    render(makeModel({ openRequest: { id: 'peers.hello', nonce: 7 } }), intents);
    expect(document.querySelector('[data-action-id="market.app.pin"]')).not.toBeNull();
    expect(document.querySelector('[data-action-id="market.app.count"]')).not.toBeNull();
    expect(document.body.textContent).toContain('3');
    click('[data-action-id="market.app.count"]');
    expect(intents.onIncrementAppCount).toHaveBeenCalledWith('peers.hello');
    click('[data-action-id="market.app.pin"]');
    expect(intents.onTogglePin).toHaveBeenCalledWith(expect.objectContaining({ id: 'peers.hello' }));
  });
});

describe('PluginMarketSurface — two-tier fullscreen', () => {
  it('enters in-app immersive, then system fullscreen, and exits via the cluster', () => {
    const intents = makeIntents();
    render(makeModel({ openRequest: { id: 'peers.hello', nonce: 9 } }), intents);

    // Header fullscreen toggle enters in-app immersive and reveals the cluster.
    click('[data-action-id="market.app.inner-fullscreen"]');
    expect(document.querySelector('[data-apprun-fs-cluster]')).not.toBeNull();
    expect(document.querySelector('[data-action-id="market.app.system-fs"]')).not.toBeNull();

    // System tier delegates to the host seam and swaps the cluster controls.
    click('[data-action-id="market.app.system-fs"]');
    expect(intents.onSystemFullscreenChange).toHaveBeenCalledWith(true);
    expect(document.querySelector('[data-action-id="market.app.system-fs-exit"]')).not.toBeNull();
    expect(document.querySelector('[data-action-id="market.app.inner-fs-exit"]')).toBeNull();

    click('[data-action-id="market.app.system-fs-exit"]');
    expect(intents.onSystemFullscreenChange).toHaveBeenLastCalledWith(false);
    expect(document.querySelector('[data-action-id="market.app.system-fs"]')).not.toBeNull();

    // Close always routes to the host back action.
    click('[data-action-id="market.app.close"]');
    expect(intents.onCloseApp).toHaveBeenCalled();
  });
});

describe('PluginMarketSurface — hard boundary', () => {
  it('does not import seed/storage/store/icon-library/runtime modules', () => {
    const dir = __dirname;
    const forbiddenModules = [
      /^lucide-react$/,
      /^react-i18next$/,
      /^zustand$/,
      /^\.\.\/catalog$/,
      /^\.\.\/bridge$/,
      /^\.\.\/railPins$/,
      /packages\/prototypes/,
      /^apps\//,
    ];
    const files = readdirSync(dir).filter((name) => name.endsWith('.tsx') || name.endsWith('.ts'))
      .filter((name) => !name.endsWith('.test.tsx'));
    for (const file of files) {
      const source = readFileSync(join(dir, file), 'utf8');
      const specifiers = [
        ...source.matchAll(/(?:import|export)[^;]*?from\s*['"]([^'"]+)['"]/g),
        ...source.matchAll(/import\s*['"]([^'"]+)['"]/g),
      ].map((match) => match[1]);
      for (const specifier of specifiers) {
        for (const pattern of forbiddenModules) {
          expect(specifier, `${file} must not import ${specifier}`).not.toMatch(pattern);
        }
      }
      // No storage access in executable code (comments stripped).
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
      expect(code, `${file} must not touch localStorage`).not.toMatch(/\blocalStorage\b/);
    }
  });
});
