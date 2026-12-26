import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Button, UIProvider } from '@peers-touch/ui';
import { MobileScopedModuleLayout } from './MobileScopedModuleLayout';

it('keeps content mounted while swapping scope controls for search and restores trigger focus', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const onCreate = vi.fn();

  function Example() {
    const [scope, setScope] = useState<'one' | 'two'>('one');
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    return <UIProvider><MobileScopedModuleLayout
      title="Example"
      scope={{ label: 'Scope', value: scope, options: ['one', 'two'], onChange: setScope }}
      search={{
        open, query, label: 'Search', placeholder: 'Search examples', cancelLabel: 'Cancel',
        openActionId: 'example.search', cancelActionId: 'example.cancel',
        onOpen: () => setOpen(true), onQueryChange: setQuery, onClose: () => { setOpen(false); setQuery(''); },
      }}
      actions={<Button actionId="example.create" label="Create" onActivate={onCreate} />}
    >
      <div data-list>{scope}</div>
    </MobileScopedModuleLayout></UIProvider>;
  }

  const action = (id: string) => container.querySelector<HTMLButtonElement>(`[data-action-id="${id}"]`);
  try {
    act(() => root.render(<Example />));
    const list = container.querySelector('[data-list]');
    act(() => action('segment.two')?.click());
    expect(list?.textContent).toBe('two');
    act(() => action('example.search')?.click());
    expect(action('segment.two')).toBeNull();
    expect(action('example.create')).toBeNull();
    expect(container.querySelector('[data-list]')).toBe(list);
    const input = container.querySelector('[data-module-search] input');
    expect(input).not.toBeNull();
    const escape = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
    act(() => { input?.dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(action('example.search'));
    expect(action('segment.two')?.getAttribute('aria-pressed')).toBe('true');
    act(() => action('example.create')?.click());
    expect(onCreate).toHaveBeenCalledOnce();
    expect(container.querySelector('[data-list]')).toBe(list);
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
