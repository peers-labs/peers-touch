import { describe, expect, it } from 'vitest';
import type { AvailableModel } from '../services/desktop_api';
import { resolveTopicModelSelection } from './topicModelSelection';

const models: AvailableModel[] = ['a', 'b'].map((provider) => ({
  id: 'shared', provider_id: provider, display_name: provider, provider_name: provider,
  enabled: true, type: 'chat', context_window: 8192,
}));

describe('exact Topic model selection', () => {
  it('keeps inheritance distinct from a complete override with the same model ID', () => {
    expect(resolveTopicModelSelection(models, '', '', 'shared', 'a'))
      .toEqual({ modelId: 'shared', providerId: 'a', inherited: true });
    expect(resolveTopicModelSelection(models, 'shared', 'b', 'shared', 'a'))
      .toEqual({ modelId: 'shared', providerId: 'b', inherited: false });
    expect(resolveTopicModelSelection(models, '', '', 'shared', 'b').providerId).toBe('b');
  });

  it.each([
    ['shared', '', 'partial'],
    ['', 'b', 'partial'],
    ['missing', 'b', 'missing'],
    ['shared', 'missing', 'missing'],
  ])('preserves invalid override %s/%s without fallback', (model, provider, reason) => {
    expect(resolveTopicModelSelection(models, model, provider, 'shared', 'a'))
      .toEqual({ modelId: model, providerId: provider, inherited: false, unavailableReason: reason });
  });

  it('rejects disabled, duplicate and absent defaults without selecting another entry', () => {
    expect(resolveTopicModelSelection([{ ...models[1], enabled: false }, models[0]],
      'shared', 'b', 'shared', 'a').unavailableReason).toBe('disabled');
    expect(resolveTopicModelSelection([...models, models[1]],
      'shared', 'b', 'shared', 'a').unavailableReason).toBe('ambiguous');
    expect(resolveTopicModelSelection(models, '', '', '', ''))
      .toEqual({ modelId: '', providerId: '', inherited: true, unavailableReason: 'unset' });
    expect(resolveTopicModelSelection(models, '', '', 'removed', 'b'))
      .toEqual({ modelId: 'removed', providerId: 'b', inherited: true, unavailableReason: 'missing' });
  });
});
