/**
 * GlobalSearchSurface behavior tests.
 *
 * CMP-D07 constraint: NO @testing-library — use react-dom/client act() +
 * ReactDOM.renderToRoot directly. These tests verify:
 *   1. DOM region hooks render (ptc-* + data-ui-*)
 *   2. SurfaceHooks injects legacy classNames/dataAttributes at correct regions
 *   3. Roving keyboard: ArrowDown/Up/Enter/Escape behavior
 *   4. Empty state renders with data-search-empty when showEmpty=true
 *   5. Progressive state shows loading indicator and disables Enter
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { StrictMode, act, type ReactNode } from 'react';
import { UIProvider } from '@peers-touch/ui';
import { GlobalSearchSurface } from './GlobalSearchSurface';
import type {
  GlobalSearchSurfaceProps,
  SearchSurfaceModel,
  SearchSurfaceIntents,
} from './search.types';

const sampleModel: SearchSurfaceModel = {
  query: 'hello',
  status: 'ready',
  isProgressive: false,
  groups: [
    {
      key: 'conversation',
      labelKey: 'search.kind.conversations',
      rows: [
        { rowKey: 'conv-1', kind: 'conversation', title: 'hello world', snippet: 'test conv' },
        { rowKey: 'conv-2', kind: 'conversation', title: 'hello friend' },
      ],
    },
  ],
  showEmpty: false,
  filters: [{ id: 'all', labelKey: 'search.tab.all', active: true }],
  pendingSources: [],
  coverage: [],
  hasMore: false,
  opening: false,
  groupTitleKey: 'search.results',
};

const makeIntents = (): SearchSurfaceIntents => ({
  onQueryChange: vi.fn(),
  onFilterChange: vi.fn(),
  onSubmit: vi.fn(),
  onRetry: vi.fn(),
  onMore: vi.fn(),
  onOpenRow: vi.fn(),
  onCopyRow: vi.fn(),
  onClose: vi.fn(),
});

const makeProps = (partial: Partial<GlobalSearchSurfaceProps> = {}): GlobalSearchSurfaceProps => ({
  open: true,
  model: sampleModel,
  intents: makeIntents(),
  t: (key: string) => key,
  ...partial,
});

let container: HTMLDivElement;
let mountedRoot: ReturnType<typeof createRoot> | undefined;

afterEach(() => {
  act(() => { mountedRoot?.unmount(); });
  mountedRoot = undefined;
  if (container.isConnected) {
    act(() => { container.parentElement?.removeChild(container); });
  }
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

function mount(node: ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mountedRoot = root;
  act(() => { root.render(<StrictMode>{node}</StrictMode>); });
  return container;
}

describe('GlobalSearchSurface — region hooks', () => {
  it('exposes the current host explanation without opening or focusing the popover', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    const info = { title: 'Current source', sections: [
      { title: 'Read scope', paragraphs: ['Original current scope'], items: ['Visible source'] },
    ] };
    const intents = makeIntents();
    mount(<UIProvider><GlobalSearchSurface
      {...makeProps({ model: { ...sampleModel, info }, intents })} /></UIProvider>);
    const button = document.querySelector<HTMLButtonElement>('.ptc-search-info')!;
    const focused = document.activeElement;
    expect(JSON.parse(button.dataset.searchInfo!)).toEqual(info);
    expect(document.querySelector('.ptc-search-popover')).toBeNull();
    const updated = { ...info, sections: [
      { title: 'Updated scope', paragraphs: ['Qualified replacement scope'] },
    ] };
    act(() => { mountedRoot!.render(<StrictMode><UIProvider><GlobalSearchSurface
      {...makeProps({ model: { ...sampleModel, info: updated }, intents })} /></UIProvider></StrictMode>); });
    expect(JSON.parse(document.querySelector<HTMLButtonElement>('.ptc-search-info')!
      .dataset.searchInfo!)).toEqual(updated);
    expect(document.activeElement).toBe(focused);
    expect(document.querySelector('.ptc-search-popover')).toBeNull();
    for (const intent of Object.values(intents)) expect(intent).not.toHaveBeenCalled();
  });

  it('renders ptc-* class on overlay and body', () => {
    const container = mount(<GlobalSearchSurface {...makeProps()} />);
    const overlay = container.querySelector('.ptc-search-overlay');
    const body = container.querySelector('.ptc-search-body');
    expect(overlay).not.toBeNull();
    expect(body).not.toBeNull();
  });

  it('merges host-injected legacy class names onto regions', () => {
    const container = mount(
      <GlobalSearchSurface
        {...makeProps()}
        hooks={{
          classNames: {
            overlay: 'pt-search-overlay',
            body: 'pt-search-body',
            row: 'pt-search-row',
          },
        }}
      />,
    );
    expect(container.querySelector('.ptc-search-overlay.pt-search-overlay')).not.toBeNull();
    expect(container.querySelector('.ptc-search-body.pt-search-body')).not.toBeNull();
    const row = container.querySelector('.ptc-search-row');
    expect(row).not.toBeNull();
    expect(row?.classList.contains('pt-search-row')).toBe(true);
  });

  it('passes host-injected data attributes onto matching regions', () => {
    const container = mount(
      <GlobalSearchSurface
        {...makeProps()}
        hooks={{
          dataAttributes: {
            body: { 'data-displayed-query': 'hello-host', 'data-focus-boundary': 'true' },
            row: { 'data-resource-id': 'conv-1-res' },
          },
        }}
      />,
    );
    const body = container.querySelector('.ptc-search-body');
    expect(body?.getAttribute('data-displayed-query')).toBe('hello-host');
    // First row should have the host-injected data attribute
    const firstRow = container.querySelector('.ptc-search-row');
    expect(firstRow?.getAttribute('data-resource-id')).toBe('conv-1-res');
  });
});

describe('GlobalSearchSurface — roving keyboard', () => {
  async function press(target: HTMLElement, key: string) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    act(() => { target.dispatchEvent(event); });
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
    return event;
  }

  it('ArrowUp keeps focus in the input before entering rows', async () => {
    const intents = makeIntents();
    const container = mount(<GlobalSearchSurface {...makeProps({ intents })} />);
    const input = container.querySelector<HTMLInputElement>('.ptc-search-input')!;
    act(() => { input.focus(); });
    await press(input, 'ArrowUp');
    expect(document.activeElement).toBe(input);
    expect(container.querySelector('.ptc-search-row.is-active')).toBeNull();
    expect(intents.onOpenRow).not.toHaveBeenCalled();
  });

  it('moves between rows and returns to the input past either edge', async () => {
    const intents = { ...makeIntents(), onSelectionChange: vi.fn() };
    const container = mount(<GlobalSearchSurface {...makeProps({ intents })} />);
    const input = container.querySelector<HTMLInputElement>('.ptc-search-input')!;
    const firstRow = container.querySelector<HTMLElement>('[data-search-row-key="conv-1"]')!;
    const lastRow = container.querySelector<HTMLElement>('[data-search-row-key="conv-2"]')!;
    act(() => { input.focus(); });
    await press(input, 'ArrowDown');
    expect(document.activeElement).toBe(firstRow);
    await press(firstRow, 'ArrowDown');
    expect(document.activeElement).toBe(lastRow);
    await press(lastRow, 'ArrowUp');
    expect(document.activeElement).toBe(firstRow);
    await press(firstRow, 'ArrowUp');
    expect(document.activeElement).toBe(input);
    expect(intents.onSelectionChange).toHaveBeenLastCalledWith(null);
    await press(input, 'ArrowDown');
    await press(firstRow, 'ArrowDown');
    await press(lastRow, 'ArrowDown');
    expect(document.activeElement).toBe(input);
    expect(intents.onSelectionChange).toHaveBeenLastCalledWith(null);
    expect(intents.onOpenRow).not.toHaveBeenCalled();
  });

  it('keeps focus in the input when there are no rows', async () => {
    const intents = makeIntents();
    const container = mount(<GlobalSearchSurface {...makeProps({
      intents, model: { ...sampleModel, groups: [] },
    })} />);
    const input = container.querySelector<HTMLInputElement>('.ptc-search-input')!;
    act(() => { input.focus(); });
    await press(input, 'ArrowDown');
    expect(document.activeElement).toBe(input);
    await press(input, 'ArrowUp');
    expect(document.activeElement).toBe(input);
    expect(intents.onOpenRow).not.toHaveBeenCalled();
  });

  it.each(['a', '中'])('typing %s on a row returns to the input without opening it', async key => {
    const intents = { ...makeIntents(), onSelectionChange: vi.fn() };
    const container = mount(<GlobalSearchSurface {...makeProps({ intents })} />);
    const input = container.querySelector<HTMLInputElement>('.ptc-search-input')!;
    act(() => {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
    await press(input, 'ArrowDown');
    const row = container.querySelector<HTMLElement>('[data-search-row-key="conv-1"]')!;
    expect(document.activeElement).toBe(row);
    const event = await press(row, key);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(intents.onSelectionChange).toHaveBeenLastCalledWith(null);
    expect(intents.onQueryChange).toHaveBeenCalledWith(`hello${key}`, true);
    expect(intents.onOpenRow).not.toHaveBeenCalled();
  });

  it('a Dead key on a row does not change the query or open the result', async () => {
    const intents = makeIntents();
    const container = mount(<GlobalSearchSurface {...makeProps({ intents })} />);
    const input = container.querySelector<HTMLInputElement>('.ptc-search-input')!;
    act(() => { input.focus(); });
    await press(input, 'ArrowDown');
    const row = container.querySelector<HTMLElement>('[data-search-row-key="conv-1"]')!;
    await press(row, 'Dead');
    expect(document.activeElement).toBe(row);
    expect(intents.onQueryChange).not.toHaveBeenCalled();
    expect(intents.onOpenRow).not.toHaveBeenCalled();
  });

  it('ArrowDown roves from input to first row', async () => {
    const intents = makeIntents();
    const container = mount(<GlobalSearchSurface {...makeProps({ intents })} />);
    const input = container.querySelector<HTMLInputElement>('.ptc-search-input')!;
    act(() => {
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
    const firstRowTarget = document.getElementById('ptc-search-row-0');
    expect(firstRowTarget).not.toBeNull();
    expect(document.activeElement).toBe(firstRowTarget);
  });

  it('Escape calls intents.onClose', () => {
    const intents = makeIntents();
    const container = mount(<GlobalSearchSurface {...makeProps({ intents })} />);
    const input = container.querySelector<HTMLInputElement>('.ptc-search-input')!;
    act(() => {
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(intents.onClose).toHaveBeenCalledTimes(1);
  });

  it('Enter on active row calls intents.onOpenRow with correct key', async () => {
    const intents = makeIntents();
    const container = mount(<GlobalSearchSurface {...makeProps({ intents })} />);
    // First row active by starting focus
    const input = container.querySelector<HTMLInputElement>('.ptc-search-input')!;
    act(() => {
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
    const firstRow = document.getElementById('ptc-search-row-0')!;
    expect(document.activeElement).toBe(firstRow);
    act(() => {
      firstRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(intents.onOpenRow).toHaveBeenCalledWith('conv-1');
  });

  it('Space on the focused result returns to the input and continues the query', async () => {
    const intents = { ...makeIntents(), onSelectionChange: vi.fn() };
    const container = mount(<GlobalSearchSurface {...makeProps({ intents })} />);
    const input = container.querySelector<HTMLInputElement>('.ptc-search-input')!;
    act(() => {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
    const row = document.getElementById('ptc-search-row-0')!;
    expect(document.activeElement).toBe(row);
    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    act(() => { row.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(intents.onSelectionChange).toHaveBeenLastCalledWith(null);
    expect(intents.onQueryChange).toHaveBeenCalledWith('hello ', true);
    expect(intents.onOpenRow).not.toHaveBeenCalled();
  });
});

describe('GlobalSearchSurface — empty state', () => {
  it('keeps the committed empty query while another draft is pending', () => {
    const container = mount(
      <GlobalSearchSurface {...makeProps({
        model: {
          ...sampleModel,
          query: 'new-query',
          displayedQuery: 'old-no-hit',
          status: 'loading',
          loadingVisible: true,
          isProgressive: false,
          groups: [],
          showEmpty: true,
        },
        t: (key, options) => key === 'search.empty.title'
          ? `No hits: ${options?.query}` : key,
      })} />,
    );
    expect(container.querySelector<HTMLInputElement>('input')?.value).toBe('new-query');
    expect(container.querySelector('.ptc-search-empty strong')?.textContent).toBe('No hits: old-no-hit');
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(container.querySelector('.ptc-search-body')?.getAttribute('aria-busy')).toBe('true');
  });

  it('renders data-search-empty when showEmpty=true and no results', () => {
    const container = mount(
      <GlobalSearchSurface
        {...makeProps({
          model: {
            ...sampleModel,
            query: 'xyz',
            showEmpty: true,
            groups: [],
            emptyTitleKey: 'search.empty.title',
          },
        })}
      />,
    );
    const empty = container.querySelector('[data-search-empty]');
    expect(empty).not.toBeNull();
  });
});

describe('GlobalSearchSurface — IME composing guard', () => {
  it('skips roving logic when keyCode is 229 (IME composition)', () => {
    const intents = makeIntents();
    const container = mount(<GlobalSearchSurface {...makeProps({ intents })} />);
    const input = container.querySelector<HTMLInputElement>('.ptc-search-input')!;
    input.focus();
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    Object.defineProperty(event, 'keyCode', { value: 229 });
    act(() => { input.dispatchEvent(event); });
    // The handler returns early on keyCode 229 — ArrowDown roving must NOT fire.
    // We verify this by checking no row received focus class.
    const rows = container.querySelectorAll('.ptc-search-row.is-active');
    expect(rows.length).toBe(0);
  });
});
