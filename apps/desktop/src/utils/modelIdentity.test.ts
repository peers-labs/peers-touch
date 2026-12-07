import { describe, expect, it } from 'vitest';

import type { AvailableModel } from '../services/desktop_api';
import {
  availableModelIdentityKey,
  findAvailableModel,
  findUniqueAvailableModelById,
  parseModelIdentityKey,
} from './modelIdentity';

const collidingModels: AvailableModel[] = [
  {
    id: 'default',
    display_name: 'Codex Default',
    provider_id: 'codex-cli',
    provider_name: 'Codex CLI',
    type: 'chat',
    context_window: 128000,
    enabled: true,
  },
  {
    id: 'default',
    display_name: 'TRAE Default',
    provider_id: 'trae-cli',
    provider_name: 'TRAE CLI',
    type: 'chat',
    context_window: 128000,
    enabled: true,
  },
];

describe('model identity', () => {
  it('round-trips provider and model as one selection key', () => {
    const key = availableModelIdentityKey(collidingModels[1]);
    expect(parseModelIdentityKey(key)).toEqual({
      provider: 'trae-cli',
      model: 'default',
    });
  });

  it('never resolves an ambiguous bare model id', () => {
    expect(findUniqueAvailableModelById(collidingModels, 'default')).toBeUndefined();
    expect(findAvailableModel(collidingModels, {
      provider: 'trae-cli',
      model: 'default',
    })?.display_name).toBe('TRAE Default');
  });
  it('accepts an empty native model only through one valid typed CLI directory row', () => {
    const model: AvailableModel = {
      ...collidingModels[0], id: '',
      execution_selection: { kind: 2, record_id: 'record', model_id: '', target_id: 'target' },
    };
    const key = availableModelIdentityKey(model);
    expect(parseModelIdentityKey(key)).toBeUndefined();
    expect(parseModelIdentityKey(key, [model])).toEqual({ provider: model.provider_id, model: '' });
    expect(parseModelIdentityKey(key, [model, model])).toBeUndefined();
    expect(parseModelIdentityKey(key, [{ ...model, enabled: false }])).toBeUndefined();
    expect(parseModelIdentityKey(key, [{
      ...model, execution_selection: { ...model.execution_selection!, kind: 1 },
    }])).toBeUndefined();
    expect(parseModelIdentityKey(key, [{
      ...model, execution_selection: { ...model.execution_selection!, target_id: '' },
    }])).toBeUndefined();
  });
});
