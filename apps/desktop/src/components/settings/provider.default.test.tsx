// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UIProvider } from '@peers-touch/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AvailableModel, ExecutionSelection } from '../../services/desktop_api';
import { ModelServiceTab } from '../ModelServiceTab';

const owner = vi.hoisted(() => ({
  runtimeDefault: { providerId: 'provider-a', modelId: 'shared-model', executionSelection: undefined as ExecutionSelection | undefined },
  defaultStatus: 'ready' as 'ready' | 'error',
  defaultSaving: false,
  setRuntimeDefault: vi.fn(),
  loadRuntimeDefault: vi.fn(),
  availableModels: [] as AvailableModel[],
}));

vi.mock('./useActiveSettingsStores', () => ({
  useActiveProviderSlice: (selector: (state: typeof owner) => unknown) => selector(owner),
}));
vi.mock('../../store/agent', () => ({
  useAgentStore: (selector: (state: typeof owner) => unknown) => selector(owner),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../ui/feedback', () => ({ notifyError: vi.fn() }));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  owner.runtimeDefault = { providerId: 'provider-a', modelId: 'shared-model', executionSelection: undefined };
  owner.defaultStatus = 'ready';
  owner.defaultSaving = false;
  owner.availableModels = [
    { provider_id: 'provider-a', provider_name: 'Provider A', display_name: 'Model A' },
    { provider_id: 'provider-b', provider_name: 'Provider B', display_name: 'Model B' },
    { provider_id: 'provider-hidden', provider_name: 'Disabled', display_name: 'Disabled', enabled: false },
    { provider_id: 'provider-image', provider_name: 'Image', display_name: 'Image', type: 'image' },
  ].map(model => ({ id: 'shared-model', type: 'chat', enabled: true, context_window: 8192, ...model }));
  owner.setRuntimeDefault.mockImplementation(async (providerId: string, modelId: string) => {
    owner.runtimeDefault = { providerId, modelId, executionSelection: owner.availableModels.find(
      model => model.provider_id === providerId && model.id === modelId,
    )?.execution_selection };
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function renderDefault() {
  await act(() => root.render(<UIProvider theme="light"><ModelServiceTab /></UIProvider>));
}

describe('Account default model', () => {
  it('saves and restores the directory CLI default without inventing a native model ID', async () => {
    const executionSelection: ExecutionSelection = {
      kind: 2, record_id: 'native-record', model_id: '', target_id: 'native-target',
    };
    owner.availableModels.push({
      id: '', display_name: 'CLI account default', provider_id: 'native-cli',
      provider_name: 'Native CLI', type: 'chat', context_window: 0, enabled: true,
      execution_selection: executionSelection,
    });
    await renderDefault();
    await act(() => host.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(
      '[role="option"][data-pt-model-provider="native-cli"]',
    )!.click());
    expect(owner.setRuntimeDefault).toHaveBeenCalledExactlyOnceWith('native-cli', '');
    expect(owner.runtimeDefault.executionSelection).toEqual(executionSelection);
    await renderDefault();
    expect(host.querySelector('[role="combobox"]')?.textContent).toContain('CLI account default');
    expect(host.querySelectorAll('[role="combobox"]')).toHaveLength(1);
  });
  it('renders one default and saves a provider-qualified choice through the Station owner', async () => {
    await renderDefault();
    const selectors = host.querySelectorAll<HTMLButtonElement>('[role="combobox"]');
    expect(selectors).toHaveLength(1);
    expect(selectors[0].textContent).toContain('Model A');
    await act(() => selectors[0].click());
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
    expect(host.querySelector('[data-action-id="select.clear"]')).toBeNull();
    const next = host.querySelector<HTMLButtonElement>('[role="option"][data-pt-model-provider="provider-b"]');
    expect(next?.getAttribute('data-pt-model-id')).toBe('shared-model');
    await act(async () => next!.click());
    expect(owner.setRuntimeDefault).toHaveBeenCalledExactlyOnceWith('provider-b', 'shared-model');
    await renderDefault();
    expect(host.querySelector('[role="combobox"]')?.textContent).toContain('Model B');
    expect(host.querySelectorAll('[role="combobox"]')).toHaveLength(1);
  });

  it.each(['saving', 'error'] as const)('prevents changing the default while %s', async state => {
    owner.defaultSaving = state === 'saving';
    owner.defaultStatus = state === 'error' ? 'error' : 'ready';
    await renderDefault();
    const selector = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    expect(selector.getAttribute('aria-disabled')).toBe('true');
    await act(() => {
      selector.click();
      selector.focus();
      selector.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowDown', bubbles: true, cancelable: true,
      }));
    });
    expect(host.querySelector('[role="option"]')).toBeNull();
    expect(owner.setRuntimeDefault).not.toHaveBeenCalled();
  });
});
