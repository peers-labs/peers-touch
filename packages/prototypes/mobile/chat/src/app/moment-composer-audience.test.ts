import { describe, expect, it } from 'vitest';
import { createInitialState } from './model';
import { reducer } from './state';

describe('Moments composer default audience', () => {
  it.each([
    ['public', 'public'],
    ['followers', 'followers'],
    ['private', 'self'],
    ['unlisted', null],
    ['', null],
  ])('opens a new draft using the saved %s setting', (visibility, audience) => {
    const saved = reducer(createInitialState(), { type: 'setting/commit', values: { visibility } });

    expect(reducer(saved, { type: 'composer/open' }).composerAudience).toBe(audience);
  });

  it('requires an explicit audience before allowing draft edits', () => {
    const saved = reducer(createInitialState(), { type: 'setting/commit', values: { visibility: 'unlisted' } });
    const opened = reducer(saved, { type: 'composer/open' });

    expect(reducer(opened, { type: 'composer/draft', value: 'Draft' })).toBe(opened);
    expect(reducer(opened, { type: 'composer/addImages', images: ['image'] })).toBe(opened);
    expect(reducer(opened, { type: 'moment/publish' })).toBe(opened);
    expect(reducer(opened, { type: 'composer/close' }).composerOpen).toBe(false);
  });

  it('retains the chosen audience when reopening an authored draft after a settings change', () => {
    const opened = reducer(createInitialState(), { type: 'composer/open' });
    const chosen = reducer(opened, { type: 'composer/audience', audience: 'self' });
    const drafted = reducer(chosen, { type: 'composer/draft', value: 'Draft' });
    const closed = reducer(drafted, { type: 'composer/close' });
    const updated = reducer(closed, { type: 'setting/commit', values: { visibility: 'followers' } });

    expect(reducer(updated, { type: 'composer/open' })).toMatchObject({
      composerOpen: true,
      composerDraft: 'Draft',
      composerAudience: 'self',
    });
  });
});
