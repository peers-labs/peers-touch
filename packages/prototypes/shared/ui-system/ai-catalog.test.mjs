import assert from 'node:assert/strict';
import test from 'node:test';
import { chatModels, INITIAL_PROVIDERS, modelKey, resolveModel } from './ai-catalog.ts';

test('same model name in different Providers retains separate task identity', () => {
  const providers = ['first', 'second'].map(id => ({
    id, name: id, kind: 'direct', enabled: true, apiKey: '', baseUrl: '',
    models: [{ id: 'shared', name: 'shared', kind: 'chat', enabled: true }],
  }));
  const models = chatModels(providers);
  assert.equal(new Set(models.map(model => model.id)).size, 2);
  assert.equal(resolveModel({ providers, defaultModel: models[0].id }, models[1].id).model.provider, 'second');
});

test('account default changes affect inherited Topics and preserve explicit overrides', () => {
  const catalog = { providers: structuredClone(INITIAL_PROVIDERS), defaultModel: modelKey('openai', 'gpt-5.4') };
  catalog.providers.find(provider => provider.id === 'codex-cli').enabled = true;
  const override = catalog.defaultModel;
  catalog.defaultModel = modelKey('codex-cli', 'default');
  assert.equal(resolveModel(catalog, '').model.provider, 'Codex CLI');
  assert.equal(resolveModel(catalog, override).model.provider, 'OpenAI-compatible');
});

test('disabling and restoring a Provider never replaces the saved pair', () => {
  const catalog = { providers: structuredClone(INITIAL_PROVIDERS), defaultModel: modelKey('openai', 'gpt-5.4') };
  catalog.providers[0].enabled = false;
  assert.equal(resolveModel(catalog, '').unavailable, 'disabled');
  assert.equal(resolveModel(catalog, '').id, catalog.defaultModel);
  catalog.providers[0].enabled = true;
  assert.equal(resolveModel(catalog, '').unavailable, null);
  assert.equal(resolveModel(catalog, modelKey('missing', 'gpt-5.4')).unavailable, 'missing');
});

test('embedding and image entries never enter the task model picker', () => {
  assert.deepEqual(chatModels(INITIAL_PROVIDERS).filter(model => model.usable).map(model => model.label), ['gpt-5.4']);
});
