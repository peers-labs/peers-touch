import { describe, expect, it } from 'vitest';
import type { AvailableModel, ExecutionSelection } from '../services/desktop_api';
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

  it('retains original record identity across rename and refuses a same-named replacement', () => {
    const execution: ExecutionSelection = { kind: 1, record_id: 'original', model_id: 'shared', target_id: '' };
    const catalog = [{ ...models[0], provider_id: 'renamed', execution_selection: execution }];
    expect(resolveTopicModelSelection(catalog, 'shared', 'a', '', '', execution)).toEqual({
      modelId: 'shared', providerId: 'renamed', inherited: false, executionSelection: execution,
    });
    expect(resolveTopicModelSelection(
      [{ ...models[0], execution_selection: { ...execution, record_id: 'replacement' } }],
      'shared', 'a', 'shared', 'a', execution,
    ).unavailableReason).toBe('missing');
  });

  it('inherits native CLI selection independently of the one-call model default', () => {
    const execution: ExecutionSelection = { kind: 2, record_id: 'cli-record', model_id: '', target_id: 'default' };
    const catalog = [{ ...models[0], id: '', provider_id: 'cli', execution_selection: execution }];
    expect(resolveTopicModelSelection(catalog, '', '', 'shared', 'a', undefined, execution)).toEqual({
      modelId: '', providerId: 'cli', inherited: true, executionSelection: execution,
    });
    for (const invalid of [{ ...execution, target_id: '' }, { ...execution, kind: 0 }]) {
      expect(resolveTopicModelSelection(catalog, '', '', 'shared', 'a', invalid)
        .unavailableReason).toBe('partial');
    }
    expect(resolveTopicModelSelection(catalog, '', '', 'shared', 'a',
      { ...execution, target_id: 'other' }).unavailableReason).toBe('missing');
  });
});
