import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySearchState, useSearchStore } from '../../store/search';
import type { Navigation } from '../../types/navigation';

const scope = vi.hoisted(() => ({ identity: 'original-actor-activation' }));
vi.mock('../../services/search', () => ({ captureSearchIdentity: () => scope.identity }));
import { openSearchFunction, SEARCH_FUNCTIONS } from './functions';

describe('original local Search navigation observation', () => {
  beforeEach(() => {
    scope.identity = 'original-actor-activation';
    useSearchStore.setState({ ...emptySearchState(), selectedKey: 'function:security' });
  });
  afterEach(() => vi.restoreAllMocks());
  function navigation(settings = vi.fn()): Navigation {
    return { settingsNav: {}, navigateTo: vi.fn(), navigateToAgentSurface: vi.fn(),
      navigateToSettings: settings };
  }

  it('observes one actual call and increments its local sequence without content Open', () => {
    const nav = navigation();
    openSearchFunction(SEARCH_FUNCTIONS[0], nav);
    expect(nav.navigateToSettings).toHaveBeenCalledExactlyOnceWith('security');
    expect(useSearchStore.getState().functionNavigationObservation).toEqual({
      sequence: 1, identity: scope.identity, rowKey: 'function:security',
      destination: { page: 'settings', tab: 'security' }, outcome: 'executed',
    });
    expect(useSearchStore.getState().openObservation).toBeNull();
    openSearchFunction(SEARCH_FUNCTIONS[0], nav);
    expect(useSearchStore.getState().functionNavigationObservation?.sequence).toBe(2);
  });

  it('preserves navigation errors and never labels a failed call executed', () => {
    const error = new Error('original failure');
    expect(() => openSearchFunction(SEARCH_FUNCTIONS[0], navigation(vi.fn(() => { throw error; }))))
      .toThrow(error);
    expect(useSearchStore.getState().functionNavigationObservation?.outcome).toBe('failed');
  });

  it('cannot republish navigation after an original scope reset', () => {
    openSearchFunction(SEARCH_FUNCTIONS[0], navigation(vi.fn(() => {
      scope.identity = 'next-activation';
      useSearchStore.setState(emptySearchState());
    })));
    expect(useSearchStore.getState().functionNavigationObservation).toBeNull();
  });

  it('does not qualify a function that was not selected by the original handler', () => {
    useSearchStore.setState({ selectedKey: 'different-row' });
    const nav = navigation();
    openSearchFunction(SEARCH_FUNCTIONS[0], nav);
    expect(nav.navigateToSettings).toHaveBeenCalledExactlyOnceWith('security');
    expect(useSearchStore.getState().functionNavigationObservation).toBeNull();
  });
});
