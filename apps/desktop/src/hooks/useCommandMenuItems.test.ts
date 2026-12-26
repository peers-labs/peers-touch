import { describe, expect, it, vi } from 'vitest';
import { buildAppletCommandItems } from './useCommandMenuItems';
import type { Page } from '../types/navigation';

describe('buildAppletCommandItems', () => {
  it('projects runtime applets into page commands that open applet:<id>', () => {
    const navigateTo = vi.fn<(page: Page) => void>();
    const items = buildAppletCommandItems(
      [
        {
          manifest: {
            id: 'peers.dashboard',
            name: 'Peers Dashboard',
            description: 'Privileged owner/admin overview.',
          },
        },
      ],
      navigateTo,
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: 'applet:peers.dashboard',
      type: 'page',
      title: 'Peers Dashboard',
      subtitle: 'Privileged owner/admin overview.',
      icon: 'PackageOpen',
    });

    items[0].action();
    expect(navigateTo).toHaveBeenCalledWith('applet:peers.dashboard');
  });

  it('omits the subtitle when the manifest has no description', () => {
    const items = buildAppletCommandItems(
      [{ manifest: { id: 'peers.note', name: 'Note' } }],
      vi.fn(),
    );
    expect(items[0].subtitle).toBeUndefined();
  });
});
