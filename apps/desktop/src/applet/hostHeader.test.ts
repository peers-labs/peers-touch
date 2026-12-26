import { describe, expect, it } from 'vitest';

import { mergeHeaderPatch, parseSetHeaderParams, type HostHeaderState } from './hostHeader';

describe('ui.setHeader param normalization', () => {
  it('accepts a well-formed header and normalizes tone/defaults', () => {
    const patch = parseSetHeaderParams({
      title: '  Tasks  ',
      subtitle: '3 pending',
      actions: [
        { id: 'save', label: 'Save' },
        { id: 'danger', label: 'Delete', tone: 'danger', disabled: true, icon: 'trash' },
        { id: 'primary', label: 'Run', tone: 'primary' },
      ],
    });
    expect(patch.title).toBe('Tasks');
    expect(patch.subtitle).toBe('3 pending');
    expect(patch.actions).toEqual([
      { id: 'save', label: 'Save', tone: 'default', disabled: false },
      { id: 'danger', label: 'Delete', tone: 'danger', disabled: true, icon: 'trash' },
      { id: 'primary', label: 'Run', tone: 'primary', disabled: false },
    ]);
  });

  it('drops invalid actions and caps the list', () => {
    const patch = parseSetHeaderParams({
      actions: [
        { id: '', label: 'no id' },
        { id: 'x', label: '' },
        null,
        'nope',
        { id: 'ok', label: 'OK' },
      ],
    });
    expect(patch.actions).toEqual([{ id: 'ok', label: 'OK', tone: 'default', disabled: false }]);
  });

  it('coerces a non-array actions value to an empty list', () => {
    expect(parseSetHeaderParams({ actions: { 0: 'x' } }).actions).toEqual([]);
  });

  it('ignores non-string title/subtitle but keeps explicit empties as clears', () => {
    expect(parseSetHeaderParams({ title: 42 }).title).toBeNull();
    expect(parseSetHeaderParams({ subtitle: '   ' }).subtitle).toBeNull();
    expect(parseSetHeaderParams({}).title).toBeUndefined();
  });

  it('merges patches while preserving omitted fields and replacing actions', () => {
    const previous: HostHeaderState = {
      title: 'Old',
      subtitle: 'Sub',
      actions: [{ id: 'a', label: 'A', tone: 'default', disabled: false }],
    };
    const merged = mergeHeaderPatch(previous, parseSetHeaderParams({ title: 'New' }));
    expect(merged.title).toBe('New');
    expect(merged.subtitle).toBe('Sub');
    expect(merged.actions).toHaveLength(1);

    const cleared = mergeHeaderPatch(previous, parseSetHeaderParams({ actions: [] }));
    expect(cleared.actions).toEqual([]);
    expect(cleared.title).toBe('Old');

    const clearedTitle = mergeHeaderPatch(previous, parseSetHeaderParams({ title: '  ' }));
    expect(clearedTitle.title).toBeUndefined();
  });
});
