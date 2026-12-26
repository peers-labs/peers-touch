import { beforeEach, describe, expect, it } from 'vitest';
import { useAppletReturn } from './appletReturn';

describe('appletReturn store', () => {
  beforeEach(() => {
    useAppletReturn.setState({ entry: null, pluginView: null });
  });

  it('starts without an entry', () => {
    expect(useAppletReturn.getState().entry).toBeNull();
    expect(useAppletReturn.getState().consume('app')).toBeNull();
  });

  it('records a plugin-market entry and hands back the matching target once', () => {
    useAppletReturn.getState().record('peers.dashboard', { kind: 'plugins', view: 'market' });

    expect(useAppletReturn.getState().consume('peers.dashboard')).toEqual({
      kind: 'plugins',
      view: 'market',
    });
    expect(useAppletReturn.getState().consume('peers.dashboard')).toBeNull();
  });

  it('ignores consumption by a different applet and keeps the entry', () => {
    useAppletReturn.getState().record('a', { kind: 'plugins', view: 'apps' });

    expect(useAppletReturn.getState().consume('b')).toBeNull();
    expect(useAppletReturn.getState().entry?.appletId).toBe('a');
  });

  it('publishes the plugin mount view only for plugin entries', () => {
    useAppletReturn.getState().record('a', { kind: 'plugins', view: 'market' });
    expect(useAppletReturn.getState().consumePluginView()).toBe('market');
    expect(useAppletReturn.getState().consumePluginView()).toBeNull();

    useAppletReturn.getState().record('b', { kind: 'settings-extensions' });
    expect(useAppletReturn.getState().consumePluginView()).toBeNull();
  });
});
