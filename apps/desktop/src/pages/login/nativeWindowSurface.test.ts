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

describe('native auth/ready window surface', () => {
  it('keeps compact auth geometry and the native overlay controls', () => {
    expect(config.app.windows[0]).toMatchObject({
      width: 360, height: 640, minWidth: 320, minHeight: 440,
      decorations: true, titleBarStyle: 'Overlay', hiddenTitle: true, maximizable: true,
    });
    expect(sizing).toContain('AUTH_WINDOW_WIDTH: f64 = 360.0');
    expect(sizing).toContain('AUTH_WINDOW_HEIGHT: f64 = 640.0');
    expect(sizing).toContain('DEFAULT_READY_WIDTH: f64 = 1200.0');
    expect(sizing).toContain('DEFAULT_READY_HEIGHT: f64 = 800.0');
  });
  it('persists user-driven ready resizes without saving programmatic auth changes', () => {
    expect(sizing).toContain('"window", "geometry.json"');
    expect(sizing).toContain('StorageKind::Config');
    expect(sizing).toContain('applying_programmatic');
    expect(sizing).not.toContain('cfg!(feature = "acceptance-webdriver")');
    expect(sizing).toContain('initialize_acceptance_placement');
  });
  it('keeps typed native surface commands and lifecycle integration', () => {
    for (const name of ['auth', 'ready']) {
      expect(native).toContain(`pub fn native_window_apply_${name}_surface`);
      expect(main).toContain(`native_surface::native_window_apply_${name}_surface`);
    }
    expect(main).toContain('window_sizing::handle_window_event');
    expect(hook).toContain('api.nativeWindowApplyReadySurface()');
    expect(hook).toContain('api.nativeWindowApplyAuthSurface()');
    expect(app).toContain('useWindowSurface(viewState)');
  });
  it('applies resize and recenter atomically on the native main queue', () => {
    expect(sizing).toContain('fn apply_window_frame');
    expect(sizing).toContain('setContentSize');
    expect(sizing).toContain('.center()');
    expect(sizing).toContain('DispatchQueue::main().exec_sync');
    expect(sizing).not.toContain('disableScreenUpdatesUntilFlush');
  });
  it('retains epoch fencing and releases the transition veil on failure', () => {
    for (const text of ['readyShellMayMount', 'appliedSurfaceRef', 'inFlightRef', 'epochRef',
      'targetSurface === appliedSurfaceRef.current', 'await nextFrame()', 'VEIL_FORCE_RELEASE_MS']) {
      expect(hook).toContain(text);
    }
    expect(app).toContain('surfaceTransition.readyShellMayMount');
    expect(app).toContain('<SurfaceTransitionVeil');
  });
});
