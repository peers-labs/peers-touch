import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import {
  backendRuntime,
  InstalledList,
  registrationFailureText,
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
    expect(html).toContain('peers.vocab · v0.1.0 · 3 runtimes');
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
    // Canonical Button exposes the blocked state via aria-disabled (it keeps
    // the control focusable so the disabled reason is reachable to AT).
    expect(html).toMatch(/aria-disabled="true"/);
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

  it('renders an Open action for an enabled applet install when a launcher is provided', () => {
    const html = renderToStaticMarkup(
      <InstalledList
        records={[record({ state: 'enabled' })]}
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

  it('hides Open for a freshly installed but not yet enabled applet', () => {
    const installed = record({ state: 'installed' });
    const html = renderToStaticMarkup(
      <InstalledList
        records={[installed]}
        running={new Set()}
        busyId={null}
        registeringId={null}
        registeredId={null}
        onRegister={vi.fn()}
        onStart={vi.fn()}
        onStop={vi.fn()}
        onOpenApplet={vi.fn()}
        onSetState={vi.fn()}
      />,
    );
    expect(html).not.toContain('data-pt-open-applet');
    // The explicit Enable action remains available so the user can gate launch.
    expect(html).toContain('data-pt-state-toggle="peers.vocab"');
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
      records: [record({ state: 'enabled' })],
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

  it('offers Enable for an installed record and Disable for an enabled one', () => {
    const onSetState = vi.fn();
    const enabled = renderToStaticMarkup(
      <InstalledList
        records={[record({ state: 'enabled' })]}
        running={new Set()}
        busyId={null}
        registeringId={null}
        registeredId={null}
        onRegister={vi.fn()}
        onStart={vi.fn()}
        onStop={vi.fn()}
        onSetState={onSetState}
      />,
    );
    expect(enabled).toContain('data-pt-state-toggle="peers.vocab"');
    expect(enabled).toContain('settings.extensions.lifecycleDisable');

    const element = InstalledList({
      records: [record({ state: 'disabled' })],
      running: new Set(),
      busyId: null,
      registeringId: null,
      registeredId: null,
      onRegister: vi.fn(),
      onStart: vi.fn(),
      onStop: vi.fn(),
      onSetState,
    });
    const button = findByProp(element, 'data-pt-state-toggle');
    (button?.props as { onClick: () => void }).onClick();
    expect(onSetState).toHaveBeenCalledWith('peers.vocab', 'enabled');
  });

  it('renders domain rows (skill/mcp/agent) with domain actions and no UEA lifecycle buttons', () => {
    const skill = {
      ...record({
        id: 'skill:skill-1', plugin_type: 'skill', name: 'Meeting Notes', state: 'enabled',
      }),
      domain: 'skill' as const,
      domainId: 'skill-1',
    };
    const html = renderToStaticMarkup(
      <InstalledList
        records={[skill]}
        running={new Set()} busyId={null} registeringId={null} registeredId={null}
        onRegister={vi.fn()} onStart={vi.fn()} onStop={vi.fn()}
        onToggleDomain={vi.fn()} onConfigureDomain={vi.fn()}
      />,
    );
    expect(html).toContain('data-pt-domain-toggle="skill:skill-1"');
    expect(html).toContain('data-pt-domain-configure="skill:skill-1"');
    expect(html).toContain('data-pt-row-type="skill"');
    expect(html).toContain('data-pt-row-type-icon="skill"');
    expect(html).not.toContain('data-pt-register-station');
    expect(html).not.toContain('data-pt-uninstall=');
  });

  it('renders the matching type glyph for applet/agent/skill/mcp/storefront rows', () => {
    const rows = [
      record({ id: 'a', plugin_type: 'applet' }),
      record({ id: 'g', plugin_type: 'agent' }),
      record({ id: 's', plugin_type: 'skill' }),
      record({ id: 'm', plugin_type: 'mcp' }),
      record({ id: 'st', plugin_type: 'storefront' }),
    ];
    const html = renderToStaticMarkup(
      <InstalledList
        records={rows}
        running={new Set()} busyId={null} registeringId={null} registeredId={null}
        onRegister={vi.fn()} onStart={vi.fn()} onStop={vi.fn()}
      />,
    );
    for (const key of ['applet', 'agent', 'skill', 'mcp']) {
      expect(html).toContain(`data-pt-row-type-icon="${key}"`);
    }
    // A storefront keeps the Store glyph instead of the generic AppWindow.
    expect(html).toContain('data-pt-row-type-icon="storefront"');
  });

  it('runs uninstall through an explicit two-step confirm', () => {
    const onRequest = vi.fn();
    const onConfirm = vi.fn();
    const baseProps = {
      records: [record()] as InstalledRecord[],
      running: new Set<string>(),
      busyId: null as string | null,
      registeringId: null as string | null,
      registeredId: null as string | null,
      onRegister: vi.fn(),
      onStart: vi.fn(),
      onStop: vi.fn(),
      onRequestUninstall: onRequest,
      onConfirmUninstall: onConfirm,
      onCancelUninstall: vi.fn(),
    };

    const idle = InstalledList(baseProps);
    const uninstall = findByProp(idle, 'data-pt-uninstall');
    expect(uninstall).not.toBeNull();
    (uninstall?.props as { onClick: () => void }).onClick();
    expect(onRequest).toHaveBeenCalledWith('peers.vocab');

    const confirming = InstalledList({ ...baseProps, confirmUninstallId: 'peers.vocab' });
    const ok = findByProp(confirming, 'data-pt-uninstall-ok');
    expect(ok).not.toBeNull();
    (ok?.props as { onClick: () => void }).onClick();
    expect(onConfirm).toHaveBeenCalledWith('peers.vocab');
  });

  it('marks a storefront as a market app without a Storefront category', () => {
    const html = renderToStaticMarkup(
      <InstalledList
        records={[record({ id: 'peers.storefront', plugin_type: 'storefront', state: 'enabled' })]}
        running={new Set()} busyId={null} registeringId={null} registeredId={null}
        onRegister={vi.fn()} onStart={vi.fn()} onStop={vi.fn()}
        onOpenApplet={vi.fn()}
      />,
    );
    expect(html).toContain('data-pt-market-badge="peers.storefront"');
    expect(html).toContain('settings.extensions.marketBadge');
    expect(html).toContain('data-pt-open-applet="peers.storefront"');
  });

  it('renders a built-in applet with Open only and no lifecycle actions', () => {
    const html = renderToStaticMarkup(
      <InstalledList
        records={[{ ...record({ id: 'peers.note', state: 'enabled' }), builtin: true }]}
        running={new Set()} busyId={null} registeringId={null} registeredId={null}
        onRegister={vi.fn()} onStart={vi.fn()} onStop={vi.fn()}
        onOpenApplet={vi.fn()}
        onRequestUninstall={vi.fn()} onConfirmUninstall={vi.fn()}
      />,
    );
    expect(html).toContain('data-pt-open-applet="peers.note"');
    expect(html).toContain('data-pt-builtin-badge="peers.note"');
    expect(html).not.toContain('data-pt-register-station="peers.note"');
    expect(html).not.toContain('data-pt-uninstall="peers.note"');
    expect(html).not.toContain('data-pt-state-toggle="peers.note"');
  });
});

describe('registrationFailureText', () => {
  const t = (key: string) => key;

  it('maps the no-actor-device session condition to an actionable message', () => {
    const raw = 'DESIGN_AMENDMENT_REQUIRED: active session has no actor-device engine (engines=[])';
    expect(registrationFailureText(t, raw)).toBe(
      'settings.extensions.registerStationUnavailable',
    );
  });

  it('falls back to the generic failure without leaking the raw diagnostic', () => {
    const text = registrationFailureText(t, new Error('some internal stack detail'));
    expect(text).toBe('settings.extensions.registerStationFailed');
    expect(text).not.toContain('internal stack detail');
  });
});
