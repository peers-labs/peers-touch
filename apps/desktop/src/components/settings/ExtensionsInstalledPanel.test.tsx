import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import {
  backendRuntime,
  InstalledList,
} from './ExtensionsInstalledPanel';
import type { InstalledRecord } from '../../extensibility/api';

function record(overrides: Partial<InstalledRecord> = {}): InstalledRecord {
  return {
    id: 'peers.vocab',
    name: 'Vocab',
    plugin_type: 'applet',
    version: '0.1.0',
    source_id: 'src',
    revision: 'abc1234',
    dir: 'installed/peers.vocab/abc1234',
    integrity: 'sha256:deadbeef',
    state: 'installed',
    installed_at: 1,
    updated_at: 1,
    history: [],
    runtimes: [
      { runtime_id: 'ui', kind: 'lynx', binding: 'B1-sandboxed-ui', dir: 'ui', consented: true, enabled: true },
      { runtime_id: 'backend', kind: 'process', binding: 'B2-process', dir: 'backend', consented: true, enabled: true },
      { runtime_id: 'agent', kind: 'agent-package', binding: 'B0-content', dir: 'agent', consented: true, enabled: true },
    ],
    ...overrides,
  };
}

/** Depth-first find the first element carrying a prop, used for event wiring. */
function findByProp(node: ReactElement | null | undefined, prop: string): ReactElement | null {
  if (!node || typeof node !== 'object') return null;
  const props = node.props as Record<string, unknown>;
  if (props && prop in props) return node;
  const children = props?.children;
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child && typeof child === 'object' && 'type' in (child as object)) {
      const found = findByProp(child as ReactElement, prop);
      if (found) return found;
    }
  }
  return null;
}

describe('ExtensionsInstalledPanel InstalledList', () => {
  it('renders the empty state when nothing is installed', () => {
    const html = renderToStaticMarkup(
      <InstalledList
        records={[]}
        running={new Set()}
        busyId={null}
        registeringId={null}
        registeredId={null}
        onRegister={vi.fn()}
        onStart={vi.fn()}
        onStop={vi.fn()}
      />,
    );
    expect(html).toContain('settings.extensions.installedEmpty');
  });

  it('renders an installed record with identity, version and runtime count', () => {
    const html = renderToStaticMarkup(
      <InstalledList records={[record()]} running={new Set()} busyId={null} registeringId={null} registeredId={null} onRegister={vi.fn()} onStart={vi.fn()} onStop={vi.fn()} />,
    );
    expect(html).toContain('data-pt-installed-plugin="peers.vocab"');
    expect(html).toContain('data-pt-plugin-state="installed"');
    expect(html).toContain('Vocab');
    expect(html).toContain('peers.vocab · v0.1.0 · applet · 3 runtimes');
  });

  it('selects the process runtime as the supervisable backend', () => {
    expect(backendRuntime(record())?.runtime_id).toBe('backend');
  });

  it('shows a Start toggle for a package with a process backend', () => {
    const html = renderToStaticMarkup(
      <InstalledList records={[record()]} running={new Set()} busyId={null} registeringId={null} registeredId={null} onRegister={vi.fn()} onStart={vi.fn()} onStop={vi.fn()} />,
    );
    expect(html).toContain('data-pt-has-backend="true"');
    expect(html).toContain('data-pt-runtime-toggle="peers.vocab/backend"');
    expect(html).toContain('settings.extensions.runtimeStart');
  });

  it('renders Stop instead of Start while the backend session is running', () => {
    const html = renderToStaticMarkup(
      <InstalledList
        records={[record()]}
        running={new Set(['peers.vocab/backend'])}
        busyId={null}
        registeringId={null}
        registeredId={null}
        onRegister={vi.fn()}
        onStart={vi.fn()}
        onStop={vi.fn()}
      />,
    );
    expect(html).toContain('settings.extensions.runtimeStop');
    expect(html).not.toContain('settings.extensions.runtimeStart');
  });

  it('hides the toggle for a pure skill/agent package with no process backend', () => {
    const skillOnly = record({
      id: 'peers.commit-changelog',
      plugin_type: 'skill',
      runtimes: [
        { runtime_id: 'skill', kind: 'agent-package', binding: 'B0-content', dir: 'skill', consented: true, enabled: true },
      ],
    });
    const html = renderToStaticMarkup(
      <InstalledList records={[skillOnly]} running={new Set()} busyId={null} registeringId={null} registeredId={null} onRegister={vi.fn()} onStart={vi.fn()} onStop={vi.fn()} />,
    );
    expect(html).toContain('data-pt-has-backend="false"');
    expect(html).not.toContain('data-pt-runtime-toggle');
  });

  it('wires the Start click to onStart(pluginId, runtimeId)', () => {
    const onStart = vi.fn();
    const element = InstalledList({
      records: [record()],
      running: new Set(),
      busyId: null,
      registeringId: null,
      registeredId: null,
      onRegister: vi.fn(),
      onStart,
      onStop: vi.fn(),
    });
    const button = findByProp(element, 'data-pt-runtime-toggle');
    expect(button).not.toBeNull();
    (button?.props as { onClick: () => void }).onClick();
    expect(onStart).toHaveBeenCalledWith('peers.vocab', 'backend');
  });

  it('wires the running Stop click to onStop(pluginId, runtimeId)', () => {
    const onStop = vi.fn();
    const element = InstalledList({
      records: [record()],
      running: new Set(['peers.vocab/backend']),
      busyId: null,
      registeringId: null,
      registeredId: null,
      onRegister: vi.fn(),
      onStart: vi.fn(),
      onStop,
    });
    const button = findByProp(element, 'data-pt-runtime-toggle');
    expect(button).not.toBeNull();
    (button?.props as { onClick: () => void }).onClick();
    expect(onStop).toHaveBeenCalledWith('peers.vocab', 'backend');
  });

  it('renders a Station register action for every installed plugin', () => {
    const html = renderToStaticMarkup(
      <InstalledList
        records={[record()]}
        running={new Set()}
        busyId={null}
        registeringId={null}
        registeredId={null}
        onRegister={vi.fn()}
        onStart={vi.fn()}
        onStop={vi.fn()}
      />,
    );
    expect(html).toContain('data-pt-register-station="peers.vocab"');
    expect(html).toContain('settings.extensions.registerStation');
  });

  it('shows the registering label and disables while in flight', () => {
    const html = renderToStaticMarkup(
      <InstalledList
        records={[record()]}
        running={new Set()}
        busyId={null}
        registeringId="peers.vocab"
        registeredId={null}
        onRegister={vi.fn()}
        onStart={vi.fn()}
        onStop={vi.fn()}
      />,
    );
    expect(html).toContain('settings.extensions.registerStationWorking');
    expect(html).toMatch(/disabled=""/);
  });

  it('wires the Register click to onRegister(pluginId)', () => {
    const onRegister = vi.fn();
    const element = InstalledList({
      records: [record()],
      running: new Set(),
      busyId: null,
      registeringId: null,
      registeredId: null,
      onRegister,
      onStart: vi.fn(),
      onStop: vi.fn(),
    });
    const button = findByProp(element, 'data-pt-register-station');
    expect(button).not.toBeNull();
    (button?.props as { onClick: () => void }).onClick();
    expect(onRegister).toHaveBeenCalledWith('peers.vocab');
  });

  it('renders an Open action for an applet install when a launcher is provided', () => {
    const html = renderToStaticMarkup(
      <InstalledList
        records={[record()]}
        running={new Set()}
        busyId={null}
        registeringId={null}
        registeredId={null}
        onRegister={vi.fn()}
        onStart={vi.fn()}
        onStop={vi.fn()}
        onOpenApplet={vi.fn()}
      />,
    );
    expect(html).toContain('data-pt-open-applet="peers.vocab"');
    expect(html).toContain('settings.extensions.openApplet');
  });

  it('hides Open for a non-applet skill package', () => {
    const skillOnly = record({ id: 'peers.commit-changelog', plugin_type: 'skill' });
    const html = renderToStaticMarkup(
      <InstalledList
        records={[skillOnly]}
        running={new Set()}
        busyId={null}
        registeringId={null}
        registeredId={null}
        onRegister={vi.fn()}
        onStart={vi.fn()}
        onStop={vi.fn()}
        onOpenApplet={vi.fn()}
      />,
    );
    expect(html).not.toContain('data-pt-open-applet');
  });

  it('hides Open for a disabled applet', () => {
    const disabled = record({ state: 'disabled' });
    const html = renderToStaticMarkup(
      <InstalledList
        records={[disabled]}
        running={new Set()}
        busyId={null}
        registeringId={null}
        registeredId={null}
        onRegister={vi.fn()}
        onStart={vi.fn()}
        onStop={vi.fn()}
        onOpenApplet={vi.fn()}
      />,
    );
    expect(html).not.toContain('data-pt-open-applet');
  });

  it('wires the Open click to onOpenApplet(pluginId)', () => {
    const onOpenApplet = vi.fn();
    const element = InstalledList({
      records: [record()],
      running: new Set(),
      busyId: null,
      registeringId: null,
      registeredId: null,
      onRegister: vi.fn(),
      onStart: vi.fn(),
      onStop: vi.fn(),
      onOpenApplet,
    });
    const button = findByProp(element, 'data-pt-open-applet');
    expect(button).not.toBeNull();
    (button?.props as { onClick: () => void }).onClick();
    expect(onOpenApplet).toHaveBeenCalledWith('peers.vocab');
  });
});
