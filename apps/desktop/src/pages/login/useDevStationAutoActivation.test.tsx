// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ensureDevStationActive: vi.fn(),
}));

vi.mock('../../services/stationCandidates', () => ({
  ensureDevStationActive: mocks.ensureDevStationActive,
}));

import { useDevStationAutoActivation } from './useDevStationAutoActivation';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let container: HTMLDivElement;
const loadStationsMock = vi.fn().mockResolvedValue(undefined);

function Host({ hydrated }: { hydrated: boolean }) {
  useDevStationAutoActivation(hydrated, () => loadStationsMock());
  return null;
}

function render(hydrated: boolean) {
  act(() => root.render(<Host hydrated={hydrated} />));
}

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('useDevStationAutoActivation', () => {
  it('activates the dev candidate once and reloads the registry', async () => {
    mocks.ensureDevStationActive.mockResolvedValue('activated');
    render(true);
    await act(async () => { await Promise.resolve(); });
    expect(mocks.ensureDevStationActive).toHaveBeenCalledTimes(1);
    expect(loadStationsMock).toHaveBeenCalledTimes(1);
  });

  it('does not reload when the station was already active', async () => {
    mocks.ensureDevStationActive.mockResolvedValue('already-active');
    render(true);
    await act(async () => { await Promise.resolve(); });
    expect(loadStationsMock).not.toHaveBeenCalled();
  });

  it('waits for registry hydration', async () => {
    mocks.ensureDevStationActive.mockResolvedValue('skipped');
    render(false);
    expect(mocks.ensureDevStationActive).not.toHaveBeenCalled();
    render(true);
    expect(mocks.ensureDevStationActive).toHaveBeenCalledTimes(1);
  });
});
