// Native shell coverage retained when the login presentation moved to ui-composite.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const config = JSON.parse(read('../../../src-tauri/tauri.conf.json'));
const sizing = read('../../../src-tauri/src/application/window_sizing.rs');
const main = read('../../../src-tauri/src/main.rs');
const native = read('../../../src-tauri/src/interface/tauri_commands/native_surface.rs');
const hook = read('../../hooks/useWindowSurface.ts');
const app = read('../../App.tsx');
const api = read('../../services/desktop_api.ts');
const northstar = read('../../ui/northstar.css');
const chatStyles = read('../../ui/chat.css');
const trafficLightRs = read('../../../src-tauri/src/application/traffic_lights.rs');

it('switches traffic-light chrome with the auth and ready surfaces', () => {
  expect(trafficLightRs).toContain('enum TrafficLightMode');
  expect(trafficLightRs).toContain('TrafficLightMode::Auth');
  expect(trafficLightRs).toContain('TrafficLightMode::Ready');
  expect(trafficLightRs).toContain('NSWindowButton::CloseButton');
  expect(trafficLightRs).toContain('NSWindowButton::MiniaturizeButton');
  expect(trafficLightRs).toContain('NSWindowButton::ZoomButton');
  expect(trafficLightRs).toContain('fn hidden_flags');
  expect(trafficLightRs).toContain('TrafficLightMode::Auth => [false, true, true]');
  expect(trafficLightRs).toContain('TrafficLightMode::Ready => [false, false, false]');
  expect(trafficLightRs).toContain('button.setHidden(hidden[slot])');
  expect(trafficLightRs).not.toContain('setFrameOrigin');
  expect(trafficLightRs).not.toContain('setFrame(');
  expect(trafficLightRs).not.toContain('NSViewFrameDidChangeNotification');
  expect(config.app.windows[0].trafficLightPosition).toBeUndefined();
  expect(trafficLightRs).toContain('DispatchQueue::main().exec_sync');
  expect(trafficLightRs).toContain('button.isHidden() == hidden[slot]');
  expect(trafficLightRs).toContain('NSLayoutConstraint::activateConstraints');
  expect(trafficLightRs).toContain('setTranslatesAutoresizingMaskIntoConstraints(false)');
  expect(trafficLightRs).toContain('constraintEqualToAnchor(&parent.centerYAnchor())');
  expect(trafficLightRs).toContain('parent.constraints().iter()');
  expect(trafficLightRs).not.toContain('addSubview');
  expect(main).not.toContain('fn configure_window_traffic_lights');
  expect(main).toContain('TrafficLightMode::Auth');
  expect(native).toContain('traffic_lights::apply(&window, TrafficLightMode::Auth)?');
  expect(native).toContain('traffic_lights::apply(&window, TrafficLightMode::Ready)?');
  expect(native).not.toContain('cfg!(feature = "acceptance-webdriver")');
  expect(northstar).toMatch(/\.ds-rail\s*\{[^}]*width:\s*60px/);
});

it('keeps the rail column hairline below the traffic-light title band', () => {
  const railRule = northstar.match(/\.ds-rail\s*\{([^}]*)\}/)?.[1] ?? '';
  expect(railRule).not.toContain('inset -1px 0 0');
  const seam = northstar.match(/\.ds-rail::after\s*\{([^}]*)\}/)?.[1] ?? '';
  expect(seam).toContain('top: var(--pt-rail-top)');
  expect(seam).toContain('width: 1px');
  expect(seam).toContain('background: color-mix(in srgb, var(--pt-text) 5%, transparent)');
});

it('uses the same opaque L1 material around the inset rounded stage', () => {
  const shell = northstar.match(/\.ds-shell\s*\{([^}]*)\}/)?.[1] ?? '';
  const rail = northstar.match(/\.ds-rail\s*\{([^}]*)\}/)?.[1] ?? '';
  const stage = northstar.match(/\.ds-stage\s*\{([^}]*)\}/)?.[1] ?? '';
  expect(shell).toContain('border-width: var(--pt-frame-inset) var(--pt-frame-inset) var(--pt-frame-inset) 0');
  expect(shell).toContain('border-color: var(--pt-frame)');
  expect(shell).toContain('background: var(--pt-frame)');
  expect(rail).toContain('background: var(--pt-frame)');
  expect(rail).not.toContain('linear-gradient');
  expect(rail).not.toContain('backdrop-filter');
  expect(stage).toContain('border-radius: max(0px, calc(var(--pt-window-radius) - var(--pt-frame-inset)))');
});

describe('native auth/ready window surface', () => {
  const mainWindow = config.app.windows[0];
  it('opens in the compact 360x640 auth window with the 320x440 floor', () => {
    expect(mainWindow.width).toBe(360);
    expect(mainWindow.height).toBe(640);
    expect(mainWindow.minWidth).toBe(320);
    expect(mainWindow.minHeight).toBe(440);
  });
  it('uses an overlay, title-hidden chrome without dropping decorations', () => {
    expect(mainWindow.decorations).toBe(true);
    expect(mainWindow.titleBarStyle).toBe('Overlay');
    expect(mainWindow.hiddenTitle).toBe(true);
    expect(mainWindow.maximizable).toBe(true);
  });
  it('reserves a slim 40px rail header band so the avatar anchors near the top', () => {
    expect(northstar).toContain('--pt-titlebar-inset: 8px');
    expect(northstar).toContain('--pt-rail-top: 40px');
    expect(northstar).toContain('padding: var(--pt-rail-top) 0 14px');
    expect(chatStyles).toMatch(/\.sc-rail-header\s*\{[^}]*height: 48px/);
    expect(chatStyles).toMatch(/\.sc-rail-header\s*\{[^}]*overflow: hidden/);
    expect(chatStyles).not.toMatch(/\.sc-rail-header\s*\{[^}]*min-height: 40px/);
  });
  it('keeps the native cluster inside the rail without shifting stage headers', () => {
    expect(northstar).not.toContain('--pt-stage-traffic-inset');
    expect(northstar).toMatch(/\.sc-settings__subbar\s*\{[^}]*padding: 8px 14px 10px;/);
    expect(chatStyles).not.toContain('--pt-stage-traffic-inset');
    expect(chatStyles).toMatch(/\.sc-rail-header\s*\{[^}]*padding: 6px 8px;/);
    const nativeConstant = (name: string) =>
      Number(trafficLightRs.match(new RegExp(`${name}: f64 = ([\\d.]+)`))?.[1]);
    const diameter = nativeConstant('LIGHT_DIAMETER');
    const inset = nativeConstant('LEADING_INSET');
    const step = nativeConstant('LIGHT_STEP');
    expect(diameter).toBeGreaterThan(0);
    expect(inset).toBeGreaterThan(0);
    expect(step).toBeGreaterThan(diameter);
    expect(inset + 2 * step + diameter).toBeLessThan(60);
  });
  it('defines the auth and ready geometry constants and ready fallback', () => {
    expect(sizing).toContain('AUTH_WINDOW_WIDTH: f64 = 360.0');
    expect(sizing).toContain('AUTH_WINDOW_HEIGHT: f64 = 640.0');
    expect(sizing).toContain('DEFAULT_READY_WIDTH: f64 = 1200.0');
    expect(sizing).toContain('DEFAULT_READY_HEIGHT: f64 = 800.0');
  });
  it('persists only ready-surface user resizes in config storage', () => {
    expect(sizing).toContain('"window", "geometry.json"');
    expect(sizing).toContain('StorageKind::Config');
    expect(sizing).toContain('applying_programmatic');
  });
  it('keeps real auth and ready sizing in acceptance builds', () => {
    expect(sizing).not.toContain('cfg!(feature = "acceptance-webdriver")');
    expect(sizing).toContain('initialize_acceptance_placement');
    expect(main).not.toContain('acceptance_window_inner_width');
  });
  it('registers both surface commands on the native surface module', () => {
    for (const name of ['auth', 'ready']) {
      expect(native).toContain(`pub fn native_window_apply_${name}_surface`);
      expect(main).toContain(`native_surface::native_window_apply_${name}_surface`);
    }
    expect(main).toContain('window_sizing::WindowSizingState::default()');
    expect(main).toContain('window_sizing::handle_window_event');
  });
  it('drives the surface from the React lifecycle through typed api wrappers', () => {
    expect(api).toContain('nativeWindowApplyAuthSurface');
    expect(api).toContain('nativeWindowApplyReadySurface');
    expect(api).toContain("'native_window_apply_auth_surface'");
    expect(api).toContain("'native_window_apply_ready_surface'");
    expect(hook).toContain("viewState === 'ready'");
    expect(hook).toContain('api.nativeWindowApplyReadySurface()');
    expect(hook).toContain('api.nativeWindowApplyAuthSurface()');
    expect(app).toContain('useWindowSurface(viewState)');
  });
  it('applies the macOS frame atomically instead of two async frame commits', () => {
    expect(sizing).toContain('fn apply_window_frame');
    expect(sizing).toContain('setContentSize');
    expect(sizing).toContain('.center()');
    expect(sizing).toContain('DispatchQueue::main().exec_sync');
    expect(sizing).not.toContain('disableScreenUpdatesUntilFlush');
  });
  it('hides the resize behind a boot veil with geometry-scoped, epoch-guarded transitions', () => {
    expect(hook).toContain('veilVisible');
    expect(hook).toContain("type WindowSurface = 'auth' | 'ready'");
    expect(hook).toContain('inFlightRef.current = true');
    for (const text of ['readyShellMayMount', 'appliedSurfaceRef', 'inFlightRef', 'epochRef',
      'targetSurface === appliedSurfaceRef.current', 'await nextFrame()', 'VEIL_FORCE_RELEASE_MS']) {
      expect(hook).toContain(text);
    }
    expect(hook).toContain("log.error('app', 'native window surface apply failed'");
    const veilSource = read('../../components/SurfaceTransitionVeil.tsx');
    expect(veilSource).toContain('pt-surface-veil');
    expect(veilSource).toContain('is-leaving');
    expect(app).toContain('mountReadyShell');
    expect(app).toContain('surfaceTransition.readyShellMayMount');
    expect(app).toContain('<SurfaceTransitionVeil');
    expect(northstar).toMatch(/\.pt-surface-veil\s*\{[^}]*position:\s*fixed[^}]*opacity:\s*1/);
    expect(northstar).toContain('transition: opacity 160ms');
    expect(northstar).toMatch(/prefers-reduced-motion: reduce[\s\S]*?\.pt-surface-veil\s*\{\s*transition: none;/);
  });
});
