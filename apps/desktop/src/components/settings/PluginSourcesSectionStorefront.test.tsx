// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const t = vi.hoisted(() => (key: string) => key);

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t }),
}));
vi.mock('@peers-touch/ui', () => {
  const dataProps = (rest: Record<string, unknown>) => {
    const props: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rest)) {
      if (key.startsWith('data-') || key.startsWith('aria-')) props[key] = value;
    }
    return props;
  };
  return {
    Alert: ({ children, ...rest }: { children?: ReactNode; [key: string]: unknown }) => (
      <div role="alert" {...dataProps(rest)}>{children}</div>
    ),
    Button: ({ label, onClick, ...rest }: { label?: ReactNode; onClick?: () => void; [key: string]: unknown }) => (
      <button type="button" onClick={onClick} {...dataProps(rest)}>{label}</button>
    ),
    Field: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    IconButton: ({ label, onClick, ...rest }: { label?: string; onClick?: () => void; [key: string]: unknown }) => (
      <button type="button" aria-label={label} onClick={onClick} {...dataProps(rest)} />
    ),
    TextField: ({ value, onValueChange, ...rest }: {
      value?: string;
      onValueChange?: (value: string) => void;
      [key: string]: unknown;
    }) => (
      <input type="text" value={value} onChange={(event) => onValueChange?.(event.target.value)} {...dataProps(rest)} />
    ),
  };
});

const feedbackMocks = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../hooks/useAppFeedback', () => ({
  useScopedFeedback: () => feedbackMocks,
}));

import { OFFICIAL_SOURCE_ID, PluginSourcesSection } from './PluginSourcesSection';

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

describe('official source card', () => {
  it('keeps source management but never offers the storefront install action', async () => {
    const listSources = vi.fn(async () => [{
      id: OFFICIAL_SOURCE_ID,
      name: 'Peers Plugin Store',
      locator: 'https://github.com/peers-labs/peers-plugins.git',
      kind: 'git',
      enabled: true,
      added_at: 1,
    }]);
    const listInstalled = vi.fn(async () => [{ id: 'peers.dashboard' }]);

    await act(async () => {
      root.render(
        <PluginSourcesSection api={{ listSources, listInstalled } as never} />,
      );
    });

    expect(container.querySelector('[data-pt-official-source]')).not.toBeNull();
    // Installing the standalone storefront belongs to the intrinsic market
    // catalog; the source card only manages provenance and removal.
    expect(container.querySelector('[data-pt-install-store]')).toBeNull();
    expect(container.querySelector('[data-pt-storefront-installed]')).toBeNull();
    expect(container.textContent).not.toContain('sourcesStoreInstall');
    expect(container.querySelector('[data-pt-source-remove="peers-plugins"]')).not.toBeNull();
    expect(listSources).toHaveBeenCalledTimes(1);
    // The inline entry browser is gone: the section no longer needs the
    // installed-plugin projection; entry installation lives in the market.
    expect(listInstalled).toHaveBeenCalledTimes(0);
  });
});
