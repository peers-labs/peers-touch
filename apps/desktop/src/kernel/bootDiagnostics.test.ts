// @vitest-environment jsdom
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import bootDocument from '../../index.html?raw';
import { coverLoading, releaseLoading } from './loadingSurface';

function diagnostics() {
  const script = bootDocument.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  if (!script) throw new Error('Missing original boot diagnostics script');
  const listeners = new Map<string, (event: Record<string, unknown>) => void>();
  const bridge = {
    addEventListener: (name: string, listener: (event: Record<string, unknown>) => void) => {
      listeners.set(name, listener);
    },
    __PT_BOOT_READY__: () => {},
    __PT_BOOT_ERROR__: (_detail: string) => {},
  };
  const log = vi.fn();
  runInNewContext(script, {
    window: bridge, document, Date, Promise, String,
    console: { log }, setTimeout: vi.fn(), clearTimeout: vi.fn(),
  });
  return {
    bridge, log,
    dispatch: (name: string, event: Record<string, unknown>) => {
      const listener = listeners.get(name);
      if (!listener) throw new Error(`Missing ${name} listener`);
      listener(event);
    },
  };
}

function errorIsVisible() {
  return document.getElementById('pt-boot-error')?.style.display === 'block';
}

describe('Original HTML boot diagnostics lifecycle', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="root"><main>Ready destination</main></div>
      <div id="pt-boot-fallback" aria-busy="true">
        <div id="pt-boot-loading"></div>
        <div id="pt-boot-error"></div>
        <pre id="pt-boot-diag"></pre>
      </div>`;
  });

  it('keeps initial and post-mount loading failures actionable', () => {
    const boot = diagnostics();
    boot.bridge.__PT_BOOT_READY__();
    boot.dispatch('error', { message: 'Module failed', filename: 'entry.js', lineno: 2 });
    expect(errorIsVisible()).toBe(true);
    expect(document.getElementById('pt-boot-diag')?.textContent).toContain('Module failed');
    expect(document.getElementById('pt-boot-fallback')?.getAttribute('aria-busy')).toBe('false');
  });

  it('logs runtime errors after release without reclaiming the ready surface', () => {
    const boot = diagnostics();
    releaseLoading();
    boot.dispatch('error', { message: 'ResizeObserver loop completed with undelivered notifications.' });
    boot.dispatch('unhandledrejection', { reason: new Error('Runtime request failed') });
    boot.dispatch('error', { target: { tagName: 'LINK', href: 'runtime.css' } });
    expect(document.getElementById('pt-boot-fallback')?.hasAttribute('data-hidden')).toBe(true);
    expect(errorIsVisible()).toBe(false);
    expect(boot.log.mock.calls.flat().join('\n')).toContain('Runtime request failed');
    expect(boot.log.mock.calls.flat().join('\n')).toContain('runtime.css');
    expect(boot.log.mock.calls.flat().join('\n')).toContain('ResizeObserver');
  });

  it('retains resource errors during cover and explicit recovery errors after release', () => {
    const boot = diagnostics();
    releaseLoading();
    coverLoading();
    boot.dispatch('error', { target: { tagName: 'SCRIPT', src: 'required.js' } });
    expect(errorIsVisible()).toBe(true);
    coverLoading();
    releaseLoading();
    boot.bridge.__PT_BOOT_ERROR__('Native transition failed');
    expect(document.getElementById('pt-boot-fallback')?.hasAttribute('data-hidden')).toBe(false);
    expect(errorIsVisible()).toBe(true);
    expect(document.getElementById('pt-boot-diag')?.textContent).toContain('Native transition failed');
  });
});
