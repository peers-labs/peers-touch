// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Collapsible } from '../src/navigation';

describe('Disclosure ownership and receipt recovery', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  function render(content: ReactNode) {
    act(() => root.render(content));
  }

  function trigger() {
    const button = container.querySelector('button');
    expect(button).not.toBeNull();
    return button!;
  }

  it('keeps the receipt under its exact tool identity and forwards root attributes', () => {
    render(
      <Collapsible title="Original receipt" open data-pt-agent-tool-call="tool-original"
        aria-label="Tool recovery" className="tool-card">
        <span data-receipt="original">Unknown outcome</span>
      </Collapsible>,
    );
    const receipt = container.querySelector('[data-receipt="original"]')!;
    const owner = receipt.closest('[data-pt-agent-tool-call]');
    expect(owner?.getAttribute('data-pt-agent-tool-call')).toBe('tool-original');
    expect(owner?.getAttribute('aria-label')).toBe('Tool recovery');
    expect(owner?.classList.contains('tool-card')).toBe(true);
  });

  it('honors the owner-controlled expansion without changing it on a click', () => {
    const onOpenChange = vi.fn();
    render(<Collapsible title="Receipt" open onOpenChange={onOpenChange}>Result</Collapsible>);
    const button = trigger();
    const panel = document.getElementById(button.getAttribute('aria-controls')!);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(panel?.hidden).toBe(false);
    expect(panel?.getAttribute('aria-labelledby')).toBe(button.id);
    act(() => button.click());
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps an unknown receipt expanded while its trigger is locked', () => {
    const onOpenChange = vi.fn();
    const onClick = vi.fn();
    render(
      <Collapsible title="Unknown outcome" open onOpenChange={onOpenChange}
        triggerProps={{ 'aria-disabled': true, title: 'Review the original receipt', onClick }}>
        Recovery actions
      </Collapsible>,
    );
    const button = trigger();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.title).toBe('Review the original receipt');
    act(() => button.click());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });

  it('lets a trigger handler cancel an uncontrolled toggle', () => {
    const onOpenChange = vi.fn();
    render(
      <Collapsible title="Details" onOpenChange={onOpenChange}
        triggerProps={{ onClick: event => event.preventDefault() }}>Details</Collapsible>,
    );
    act(() => trigger().click());
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('applies receipt locks and their reason to the separate title action', () => {
    const onTitleActivate = vi.fn();
    render(<Collapsible title="Review required" onTitleActivate={onTitleActivate}
      triggerProps={{ 'aria-disabled': true, title: 'Review the original receipt' }}>Details</Collapsible>);
    const title = container.querySelector<HTMLButtonElement>('.pt-collapsible-title-action')!;
    expect(title.getAttribute('aria-disabled')).toBe('true');
    expect(title.title).toBe('Review the original receipt');
    act(() => title.click());
    expect(onTitleActivate).not.toHaveBeenCalled();
    render(<Collapsible title="Ready" onTitleActivate={onTitleActivate}>Details</Collapsible>);
    act(() => title.click());
    expect(onTitleActivate).toHaveBeenCalledOnce();
  });

  it('preserves a draft while hidden and restores focus before hiding it', () => {
    const view = (open: boolean) => (
      <Collapsible title="Advanced" open={open}><input aria-label="Draft" defaultValue="keep" /></Collapsible>
    );
    render(view(true));
    const input = container.querySelector('input')!;
    act(() => input.focus());
    input.value = 'edited';
    render(view(false));
    expect(document.activeElement).toBe(trigger());
    expect(input.closest('[hidden]')).not.toBeNull();
    render(view(true));
    expect(container.querySelector('input')).toBe(input);
    expect(input.value).toBe('edited');
  });

  it('returns focus when conditional content is removed', () => {
    const view = (open: boolean) => (
      <Collapsible title="Result" open={open} keepMounted={false}><input aria-label="Result" /></Collapsible>
    );
    render(view(true));
    act(() => container.querySelector('input')!.focus());
    render(view(false));
    expect(container.querySelector('input')).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('removes closed animated content when there is no pending transition', () => {
    const view = (open: boolean) => (
      <Collapsible title="Result" open={open} keepMounted={false} motion="height">
        <input aria-label="Result" />
      </Collapsible>
    );
    render(view(true));
    expect(container.querySelector('input')).not.toBeNull();
    render(view(false));
    expect(container.querySelector('input')).toBeNull();
    const panel = document.getElementById(trigger().getAttribute('aria-controls')!)!;
    expect(panel.getAttribute('aria-hidden')).toBe('true');
    expect(panel.inert).toBe(true);
  });
});
