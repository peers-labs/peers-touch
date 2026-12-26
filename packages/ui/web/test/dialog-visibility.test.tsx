// @vitest-environment jsdom
import { act, type ContextType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog, Drawer } from '../src/overlays';
import { OverlayContext } from '../src/provider';

describe('modal overlay visibility', () => {
  let container: HTMLDivElement;
  let portal: HTMLDivElement;
  let root: Root;
  let host: NonNullable<ContextType<typeof OverlayContext>>;

  beforeEach(() => {
    container = document.createElement('div');
    portal = document.createElement('div');
    document.body.append(container, portal);
    root = createRoot(container);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    host = {
      element: portal,
      register: () => () => {},
      isTop: () => true,
      restoreFocus: () => {},
      focusOrigin: () => null,
    };
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    portal.remove();
    vi.unstubAllGlobals();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  function render(content: ReactNode) {
    act(() => root.render(<OverlayContext.Provider value={host}>{content}</OverlayContext.Provider>));
  }

  it('shows the Dialog surface instead of gating it on anchor positioning', () => {
    render(<Dialog open title="Find People" onDismiss={() => {}}>body</Dialog>);
    const dialog = portal.querySelector<HTMLElement>('.pt-dialog')!;
    expect(dialog).not.toBeNull();
    expect(dialog.style.visibility).not.toBe('hidden');
  });

  it('shows the Drawer surface with its product-owned header', () => {
    render(<Drawer open title="Panel" closable={false} onDismiss={() => {}}>body</Drawer>);
    const drawer = portal.querySelector<HTMLElement>('.pt-drawer-right')!;
    expect(drawer).not.toBeNull();
    expect(drawer.style.visibility).not.toBe('hidden');
  });
});
