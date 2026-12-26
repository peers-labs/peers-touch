// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { ModuleGantry } from './ModuleGantry';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function render(element: React.ReactNode) {
  act(() => root.render(<UIProvider>{element}</UIProvider>));
}

describe('ModuleGantry rail preset', () => {
  it('renders injected tabs, search tile and arbitrary actions', () => {
    render(
      <ModuleGantry
        preset="rail"
        tabs={[{ value: 'tasks', label: 'Tasks' }, { value: 'agents', label: 'Agents' }]}
        tabValue="tasks"
        onTabChange={vi.fn()}
        searchLabel="Search"
        closeLabel="Close"
        actions={<button type="button" data-testid="inject-action">+</button>}
      />,
    );
    expect(host.textContent).toContain('Tasks');
    expect(host.textContent).toContain('Agents');
    expect(host.querySelector('[data-testid="inject-action"]')).not.toBeNull();
    expect(host.querySelector('[data-rail-search]')).not.toBeNull();
  });

  it('swaps the row to the inline search field when open and closes via Escape', () => {
    const onClose = vi.fn();
    render(
      <ModuleGantry
        preset="rail"
        searchOpen
        onSearchOpenChange={vi.fn()}
        query="abc"
        onQueryChange={vi.fn()}
        searchLabel="Search"
        closeLabel="Close"
        onCloseSearch={onClose}
      />,
    );
    const input = host.querySelector('input');
    expect(input).not.toBeNull();
    expect(input?.getAttribute('value')).toBe('abc');
    act(() => {
      input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('renders the compact node instead of tabs when compact', () => {
    render(
      <ModuleGantry
        preset="rail"
        compact
        compactNode={<button type="button" data-testid="compact">current</button>}
        tabs={[{ value: 'tasks', label: 'Tasks' }]}
      />,
    );
    expect(host.querySelector('[data-testid="compact"]')).not.toBeNull();
    expect(host.textContent).not.toContain('Tasks');
  });
});

describe('ModuleGantry bar preset', () => {
  it('renders the inline search and actions without a toggle tile', () => {
    render(
      <ModuleGantry
        scopeIsland
        value="feed"
        onChange={vi.fn()}
        tabs={[{ value: 'feed', label: 'Feed' }, { value: 'circles', label: 'Circles' }]}
        search={{ query: '', onQueryChange: vi.fn(), placeholder: 'Search', label: 'Search' }}
        actions={<button type="button" data-testid="add">+</button>}
      />,
    );
    expect(host.querySelector('.pt-scope-island')).not.toBeNull();
    expect(host.querySelector('.pt-scope-search')).not.toBeNull();
    expect(host.querySelector('[data-testid="add"]')).not.toBeNull();
  });
});
