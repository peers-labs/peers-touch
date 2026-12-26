import { describe, expect, it } from 'vitest';
import { geometry } from '@peers-touch/ui';
import {
  conversationDockInsets,
  conversationHorizontalInsets,
} from './conversationLayout';

describe('conversation dock geometry', () => {
  it('keeps the composer and queue dock symmetric at the shared outer inset', () => {
    const insets = conversationDockInsets();
    expect(insets.left).toBe(geometry.composer.outerInset);
    expect(insets.right).toBe(geometry.composer.outerInset);
    expect(insets.left).toBe(insets.right);
  });

  it('keeps lane reservations on the reading column only', () => {
    const withLanes = conversationHorizontalInsets(true, true);
    expect(withLanes.left).not.toBe(withLanes.right);
    const withoutIndex = conversationHorizontalInsets(true, false);
    expect(withoutIndex.left).toBeLessThan(withLanes.left);
  });
});
