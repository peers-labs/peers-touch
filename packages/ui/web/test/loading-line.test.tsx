// @vitest-environment jsdom
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LoadingLine } from '../src/feedback';

describe('LoadingLine', () => {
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
  });

  it('renders a compact in-flow status with label', () => {
    act(() => root.render(<LoadingLine label="Loading" />));
    const el = container.querySelector('[role="status"]');
    expect(el).not.toBeNull();
    expect(el?.classList.contains('pt-loading-line')).toBe(true);
    expect(container.textContent).toContain('Loading');
    expect(container.querySelector('.pt-spinner')).not.toBeNull();
  });

  it('renders nothing when inactive', () => {
    act(() => root.render(<LoadingLine active={false} label="Loading" />));
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
});
