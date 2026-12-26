import { describe, expect, it } from 'vitest';
import { clampComposerModelLabel } from './composer-model-picker';

describe('clampComposerModelLabel', () => {
  it('keeps labels at or below 25 characters unchanged', () => {
    expect(clampComposerModelLabel('Account default · Peers')).toBe('Account default · Peers');
  });

  it('truncates longer labels to 25 characters plus an ellipsis', () => {
    const label = 'Account default · Doubao Seed 2.1 Pro (Ark endpoint)';
    const clamped = clampComposerModelLabel(label);
    expect(Array.from(clamped)).toHaveLength(26);
    expect(clamped.endsWith('…')).toBe(true);
    expect(clamped.slice(0, 25)).toBe(label.slice(0, 25));
  });

  it('counts unicode code points rather than UTF-16 units', () => {
    const label = '模型名称'.repeat(10);
    const clamped = clampComposerModelLabel(label);
    expect(Array.from(clamped)).toHaveLength(26);
  });
});
