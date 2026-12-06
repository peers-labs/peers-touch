import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { CronToolbarSurface } from './CronToolbarSurface';

let root: Root;
let container: HTMLDivElement;
const changeQuery = vi.fn();
const create = vi.fn();
const parentEscape = vi.fn();
const labels = {
  title: 'Cron', active: '2 active', search: 'Search jobs',
  searchPlaceholder: 'Search jobs', closeSearch: 'Close search', newJob: 'New job',
};

function click(action: string) {
  act(() => container.querySelector<HTMLButtonElement>(`[data-action-id="${action}"]`)?.click());
}
function escape(options: KeyboardEventInit = {}) {
  act(() => container.querySelector('input')?.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...options })));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: false, addEventListener() {}, removeEventListener() {},
  })));
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  window.addEventListener('keydown', parentEscape);
  act(() => root.render(<UIProvider><CronToolbarSurface labels={labels}
    query="Daily" onQueryChange={changeQuery} onCreate={create} /></UIProvider>));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.removeEventListener('keydown', parentEscape);
  vi.unstubAllGlobals();
});

it('keeps Escape local and restores the trigger after clearing the query', () => {
  expect(container.querySelector('input')).toBeNull();
  click('cron-search-open');
  expect(document.activeElement).toBe(container.querySelector('input'));
  escape();
  expect(changeQuery).toHaveBeenCalledWith('');
  expect(parentEscape).not.toHaveBeenCalled();
  expect(container.querySelector('input')).toBeNull();
  expect(document.activeElement).toBe(container.querySelector('[data-action-id="cron-search-open"]'));
});

it('does not dismiss an input-method composition, including the legacy 229 signal', () => {
  click('cron-search-open');
  escape({ isComposing: true });
  escape({ keyCode: 229 });
  expect(changeQuery).not.toHaveBeenCalled();
  expect(container.querySelector('input')).not.toBeNull();
  click('cron-search-close');
  expect(changeQuery).toHaveBeenCalledOnce();
});

it('dispatches the plus action once without changing the active search', () => {
  click('cron-search-open');
  click('cron-new');
  expect(create).toHaveBeenCalledOnce();
  expect(changeQuery).not.toHaveBeenCalled();
  expect(container.querySelector('input')?.value).toBe('Daily');
});
