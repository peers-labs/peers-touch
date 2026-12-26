// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TurnTranscript } from './turn-transcript';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('TurnTranscript live process', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  function render(live: boolean) {
    act(() => root.render(
      <TurnTranscript recordLabel="record" duration="1s" live={live}
        process={<div data-testid="process">thinking</div>}>
        answer
      </TurnTranscript>,
    ));
  }

  it('expands while live and exposes the process', () => {
    render(true);
    const record = host.querySelector('[data-turn-record]')!;
    expect(record.classList.contains('is-live')).toBe(true);
    expect(record.classList.contains('is-open')).toBe(true);
    expect(host.querySelector('[data-turn-process]')?.getAttribute('inert')).toBeNull();
    expect(host.querySelector('button[aria-expanded="true"]')).not.toBeNull();
  });

  it('starts folded when not live', () => {
    render(false);
    const record = host.querySelector('[data-turn-record]')!;
    expect(record.classList.contains('is-collapsed')).toBe(true);
    expect(record.classList.contains('is-live')).toBe(false);
    expect(host.querySelector('[data-turn-process]')?.hasAttribute('inert')).toBe(true);
  });
});
