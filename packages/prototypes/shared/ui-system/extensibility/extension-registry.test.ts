import { describe, expect, it, vi } from 'vitest';
import { ExtensionRegistry, compareContributions } from './extension-registry';
import { EXTENSION_POINTS, type ContributionInput } from './types';

function contribution(overrides: Partial<ContributionInput> = {}): ContributionInput {
  return {
    id: 'peers.demo/command.x',
    ep: EXTENSION_POINTS.COMMAND,
    pluginId: 'peers.demo',
    pluginVersion: '1.0.0',
    name: 'x',
    title: 'X',
    order: 50,
    binding: 'B0-content',
    trust: 'L0-official',
    placement: 'extension-zone',
    ...overrides,
  };
}

describe('ExtensionRegistry', () => {
  it('registers, lists ordered and filters by extension point', () => {
    const registry = new ExtensionRegistry();
    registry.register(contribution({ id: 'b', order: 20 }));
    registry.register(contribution({ id: 'a', order: 10 }));
    registry.register(contribution({ id: 'settings.1', ep: EXTENSION_POINTS.SETTINGS_SECTION, order: 1 }));

    const commands = registry.list(EXTENSION_POINTS.COMMAND);
    expect(commands.map((c) => c.id)).toEqual(['a', 'b']);
    expect(registry.list(EXTENSION_POINTS.SETTINGS_SECTION).map((c) => c.id)).toEqual(['settings.1']);
  });

  it('unregisters a single contribution via id and disposer', () => {
    const registry = new ExtensionRegistry();
    const result = registry.register(contribution());
    expect(registry.size()).toBe(1);
    expect(registry.unregister('peers.demo/command.x')).toBe(true);
    expect(registry.size()).toBe(0);

    const second = registry.register(contribution({ id: 'y' }));
    second.dispose();
    expect(registry.get('y')).toBeUndefined();
  });

  it('unregisters every contribution of a plugin on uninstall', () => {
    const registry = new ExtensionRegistry();
    registry.register(contribution({ id: 'one', pluginId: 'peers.demo' }));
    registry.register(contribution({ id: 'two', pluginId: 'peers.demo' }));
    registry.register(contribution({ id: 'other', pluginId: 'peers.other' }));

    expect(registry.unregisterPlugin('peers.demo')).toBe(2);
    expect(registry.size()).toBe(1);
    expect(registry.get('other')?.pluginId).toBe('peers.other');
  });

  it('disables contributions without removing them and excludes by default', () => {
    const registry = new ExtensionRegistry();
    registry.register(contribution());
    expect(registry.setEnabled('peers.demo/command.x', false)).toBe(true);
    expect(registry.list(EXTENSION_POINTS.COMMAND)).toHaveLength(0);
    expect(registry.list(EXTENSION_POINTS.COMMAND, { includeDisabled: true })).toHaveLength(1);
  });

  it('notifies subscribers on mutation and supports unsubscribe', () => {
    const registry = new ExtensionRegistry();
    const listener = vi.fn();
    const unsubscribe = registry.subscribe(listener);
    registry.register(contribution());
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    registry.register(contribution({ id: 'second' }));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('exposes a cached snapshot compatible with useSyncExternalStore', () => {
    const registry = new ExtensionRegistry();
    const first = registry.getSnapshot();
    registry.register(contribution());
    const second = registry.getSnapshot();
    expect(first).not.toBe(second);
    expect(second).toHaveLength(1);
    expect(registry.getSnapshot()).toBe(second);
  });

  it('refuses to let a different plugin overwrite an existing contribution id', () => {
    const registry = new ExtensionRegistry();
    registry.register(contribution());
    expect(() => registry.register(contribution({ pluginId: 'peers.evil' }))).toThrow(/owned by/);
  });

  it('requires identity fields', () => {
    const registry = new ExtensionRegistry();
    expect(() => registry.register({} as ContributionInput)).toThrow(/requires id/);
  });

  it('orders by order then plugin then id', () => {
    const items = [
      contribution({ id: 'z', order: 10, pluginId: 'p' }),
      contribution({ id: 'a', order: 10, pluginId: 'p' }),
      contribution({ id: 'm', order: 5, pluginId: 'q' }),
    ];
    expect([...items].sort(compareContributions).map((c) => c.id)).toEqual(['m', 'a', 'z']);
  });
});
