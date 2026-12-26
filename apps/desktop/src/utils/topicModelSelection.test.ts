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

  it('falls back to the first enabled model only when no identity was configured', () => {
    expect(resolveTopicModelSelection(models, '', '', '', '', undefined, undefined, true))
      .toEqual({
        modelId: 'shared', providerId: 'a', inherited: true, fallback: true,
      });
    // Disabled catalog entries are skipped, but an explicit broken identity
    // still keeps its error instead of being silently replaced.
    expect(resolveTopicModelSelection(
      [{ ...models[0], enabled: false }, models[1]],
      '', '', '', '', undefined, undefined, true,
    )).toMatchObject({ modelId: 'shared', providerId: 'b', fallback: true });
    expect(resolveTopicModelSelection(models, 'missing', 'b', '', '', undefined, undefined, true)
      .unavailableReason).toBe('missing');
    expect(resolveTopicModelSelection(
      [{ ...models[0], enabled: false }],
      '', '', '', '', undefined, undefined, true,
    ).unavailableReason).toBe('unset');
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

  it('does not infer immutable identity when the catalog omitted execution_selection', () => {
    const record = 'a42a904f-5f0e-4523-ae8d-7dd5c629e8d3';
    const endpoint = 'ep-20260623145021-n4xdm';
    const topicExecution: ExecutionSelection = {
      kind: 1, record_id: record, model_id: endpoint, target_id: '',
    };
    const catalog = [{
      id: endpoint, provider_id: 'ark', provider_name: 'ByteDance Ark',
      display_name: 'Doubao Seed 2.1 Pro (Ark endpoint)', enabled: true, type: 'chat',
      context_window: 256000,
    }] as AvailableModel[];
    const result = resolveTopicModelSelection(
      catalog, endpoint, 'ark', '', '', topicExecution,
    );
    expect(result.unavailableReason).toBe('missing');
    expect(result.providerId).toBe('ark');
    expect(result.executionSelection).toBe(topicExecution);
  });

  it('reconciles a legacy provider UUID alias to the catalog provider key', () => {
    const record = 'a42a904f-5f0e-4523-ae8d-7dd5c629e8d3';
    const endpoint = 'ep-20260623145021-n4xdm';
    const catalog = [{
      id: endpoint, provider_id: 'ark', provider_name: 'ByteDance Ark', enabled: true,
      type: 'chat', context_window: 256000,
      execution_selection: { kind: 1, record_id: record, model_id: endpoint, target_id: '' },
    }] as AvailableModel[];
    const result = resolveTopicModelSelection(catalog, endpoint, record, '', '');
    expect(result.unavailableReason).toBeUndefined();
    expect(result.providerId).toBe('ark');
  });

  it('normalizes an omitted empty MODEL target without changing its record', () => {
    const endpoint = 'ep-20260623145021-n4xdm';
    const topicExecution: ExecutionSelection = {
      kind: 1, record_id: 'original', model_id: endpoint, target_id: '',
    };
    const catalog = [{
      ...models[0], id: endpoint,
      execution_selection: { kind: 1, record_id: 'original', model_id: endpoint },
    }] as AvailableModel[];
    expect(resolveTopicModelSelection(catalog, endpoint, 'a', '', '', topicExecution)
      .unavailableReason).toBeUndefined();
  });

  it('rejects a CLI choice or provider display label as a direct identity alias', () => {
    const direct: ExecutionSelection = {
      kind: 1, record_id: 'original', model_id: 'shared', target_id: '',
    };
    const cli = { ...models[0], execution_selection: {
      ...direct, kind: 2, target_id: 'default',
    } };
    expect(resolveTopicModelSelection([cli], 'shared', 'a', '', '', direct)
      .unavailableReason).toBe('missing');
    expect(resolveTopicModelSelection([cli], 'shared', 'original', '', '')
      .unavailableReason).toBe('missing');
    expect(resolveTopicModelSelection([{ ...models[0], provider_name: 'visible label' }],
      'shared', 'visible label', '', '').unavailableReason).toBe('missing');
  });
});
