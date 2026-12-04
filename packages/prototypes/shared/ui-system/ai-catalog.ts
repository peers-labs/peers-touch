/** The north-star frame owns this catalog; Settings and Chat consume it. */
export type Provider = {
  id: string; name: string; kind: 'direct' | 'cli'; enabled: boolean;
  apiKey: string; baseUrl: string;
  models: { id: string; name: string; kind: 'chat' | 'image' | 'embedding'; enabled: boolean }[];
};

export interface AiCatalog {
  providers: Provider[];
  /** A complete Provider/model pair, also used by Topic-local overrides. */
  defaultModel: string;
}

export const modelKey = (providerId: string, modelId: string) => JSON.stringify([providerId, modelId]);

export const INITIAL_PROVIDERS: Provider[] = [
  { id: 'ark', name: 'Ark', kind: 'direct', enabled: true, apiKey: 'prototype-key', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: [{ id: 'doubao-seed-2.1-pro', name: 'Doubao Seed 2.1 Pro (Ark endpoint)', kind: 'chat', enabled: true }] },
  { id: 'openai', name: 'OpenAI-compatible', kind: 'direct', enabled: true, apiKey: 'sk-proj-xxxxxxxxxxxxxxxx', baseUrl: 'https://api.openai.com/v1',
    models: [
      { id: 'gpt-5.4', name: 'gpt-5.4', kind: 'chat', enabled: true },
      { id: 'text-embedding-3', name: 'text-embedding-3', kind: 'embedding', enabled: true },
      { id: 'dall-e-4', name: 'dall-e-4', kind: 'image', enabled: false },
    ] },
  { id: 'anthropic', name: 'Anthropic', kind: 'direct', enabled: false, apiKey: 'sk-ant-xxxxxxxxxxxxxxxx', baseUrl: 'https://api.anthropic.com',
    models: [{ id: 'claude-sonnet-4', name: 'claude-sonnet-4', kind: 'chat', enabled: true }] },
  { id: 'ollama', name: 'Ollama (local)', kind: 'direct', enabled: false, apiKey: '', baseUrl: 'http://127.0.0.1:11434',
    models: [
      { id: 'deepseek-v3', name: 'deepseek-v3', kind: 'chat', enabled: false },
      { id: 'nomic-embed', name: 'nomic-embed-text', kind: 'embedding', enabled: true },
    ] },
  { id: 'codex-cli', name: 'Codex CLI', kind: 'cli', enabled: false, apiKey: '', baseUrl: 'codex --json exec',
    models: [{ id: 'default', name: 'default', kind: 'chat', enabled: true }] },
];

export function chatModels(providers: readonly Provider[]) {
  return providers.flatMap(provider => provider.models.filter(model => model.kind === 'chat')
    .map(model => ({
      id: modelKey(provider.id, model.id), modelId: model.id, label: model.name, provider: provider.name, providerId: provider.id,
      usable: provider.enabled && model.enabled,
    })));
}

export function resolveModel(catalog: AiCatalog, override: string) {
  const id = override || catalog.defaultModel;
  const model = chatModels(catalog.providers).find(item => item.id === id);
  const unavailable: 'unset' | 'missing' | 'disabled' | null =
    !id ? 'unset' : !model ? 'missing' : !model.usable ? 'disabled' : null;
  return { id, model, unavailable };
}
