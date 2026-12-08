// @vitest-environment jsdom
import { act, useState, type ContextType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Select } from '../src/selection';
import { OverlayContext } from '../src/provider';

describe('Select field clearing', () => {
  let container: HTMLDivElement;
  let portal: HTMLDivElement;
  let root: Root;
  let host: NonNullable<ContextType<typeof OverlayContext>>;
  const options = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }];

  beforeEach(() => {
    container = document.createElement('div');
    portal = document.createElement('div');
    document.body.append(container, portal);
    root = createRoot(container);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    host = {
      element: portal, register: () => () => {}, isTop: () => true,
      restoreFocus: () => {}, focusOrigin: () => null,
    };
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove(); portal.remove();
    vi.unstubAllGlobals();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  function render(view: ReactNode) {
    act(() => root.render(<OverlayContext.Provider value={host}>{view}</OverlayContext.Provider>));
  }
  function trigger() { return container.querySelector<HTMLButtonElement>('[role="combobox"]')!; }
  function clear() { return container.querySelector<HTMLButtonElement>('[data-action-id="select.clear"]'); }

  it('clears a controlled value once, closes choices, and restores field focus', () => {
    const changed = vi.fn();
    function View() {
      const [value, setValue] = useState<string | undefined>('a');
      return <Select value={value} options={options} label="Responder" clearable
        placeholder="Choose responder" onValueChange={next => {
          changed(next); setValue(typeof next === 'string' ? next : undefined);
        }} />;
    }
    render(<View />);
    expect(clear()?.getAttribute('aria-label')).toBe('Clear selection');
    expect(trigger().contains(clear())).toBe(false);
    act(() => trigger().click());
    expect(portal.querySelector('[role="listbox"]')).not.toBeNull();
    expect(portal.querySelector('[data-action-id="select.clear"]')).toBeNull();
    act(() => clear()!.click());
    expect(changed).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(trigger().textContent).toBe('Choose responder');
    expect(clear()).toBeNull();
    expect(portal.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it.each([undefined, '', []])('hides clearing for empty value %j', value => {
    render(<Select options={options} value={value} clearable />);
    expect(clear()).toBeNull();
  });

  it('keeps zero selectable and disables clearing with the field', () => {
    const changed = vi.fn();
    render(<Select options={[{ value: 0, label: 'Zero' }]} value={0} clearable disabled onValueChange={changed} />);
    expect(clear()).not.toBeNull();
    expect(clear()?.getAttribute('aria-disabled')).toBe('true');
    act(() => clear()!.click());
    expect(changed).not.toHaveBeenCalled();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
  });

  it('uses an empty array for multi-select and resets search before reopening', () => {
    const changed = vi.fn(), queried = vi.fn();
    render(<Select options={options} defaultValue={['a', 'b']} multiple searchable clearable
      onValueChange={changed} onQueryChange={queried} />);
    act(() => trigger().click());
    const input = portal.querySelector<HTMLInputElement>('input')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Alpha');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(portal.querySelectorAll('[role="option"]')).toHaveLength(1);
    act(() => clear()!.click());
    expect(changed).toHaveBeenCalledExactlyOnceWith([]);
    expect(queried).toHaveBeenLastCalledWith('');
    act(() => trigger().click());
    expect(portal.querySelector<HTMLInputElement>('input')?.value).toBe('');
    expect(portal.querySelectorAll('[role="option"]')).toHaveLength(2);
  });

  it('honors a parent reset to undefined after a selection', () => {
    const view = (value: string | undefined) => <Select options={options} value={value} clearable placeholder="Empty" />;
    render(view('a'));
    render(view(undefined));
    expect(trigger().textContent).toBe('Empty');
    expect(clear()).toBeNull();
  });

  it('preserves option keyboard navigation and keeps checks after the label', () => {
    render(<Select options={options} defaultValue="b" clearable />);
    act(() => trigger().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    const choices = [...portal.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(choices).toHaveLength(2);
    expect(choices[1].lastElementChild?.className).toBe('pt-select-option-indicator');
    expect(choices[1].querySelector('.pt-select-option-label')?.textContent).toBe('Beta');
    act(() => choices[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    expect(document.activeElement).toBe(choices[1]);
    act(() => choices[0].click());
    expect(trigger().textContent).toBe('Alpha');
    expect(portal.querySelector('[role="listbox"]')).toBeNull();
  });

  it('renders a compact search field with the supplied localized placeholder', () => {
    render(<Select options={options} searchable searchPlaceholder="Search models..." emptyLabel="No match" />);
    act(() => trigger().click());
    const frame = portal.querySelector<HTMLElement>('.pt-select-search');
    const input = frame?.querySelector<HTMLInputElement>('input');
    expect(frame?.getAttribute('data-appearance')).toBe('search');
    expect(frame?.getAttribute('data-density')).toBe('compact');
    expect(input?.getAttribute('placeholder')).toBe('Search models...');
    expect(input?.getAttribute('aria-label')).toBe('Search models...');
  });
});
