import { BrandMark, type BrandId } from '@peers-touch/ui';
import { ComposerModelPicker, ComposerModelChoice } from '@peers-touch/ui-composite';
import { chatModels, resolveModel, type AiCatalog } from '../../ai-catalog';
import enChat from '../../../../../locales/en/chat.json';
import zhChat from '../../../../../locales/zh-CN/chat.json';
import { usePrefs } from '../../prefs';

export function AgentModelPicker({ catalog, modelId, onSelect }: {
  catalog: AiCatalog;
  modelId: string;
  onSelect: (id: string) => void;
}) {
  const prefs = usePrefs();
  const copy = prefs.locale === 'zh-CN' ? zhChat : enChat;
  const selection = resolveModel(catalog, modelId);
  const brands: Record<string, BrandId> = { ark: 'doubao', openai: 'openai', anthropic: 'anthropic', ollama: 'ollama', 'codex-cli': 'codex' };
  const toChoice = (model: ReturnType<typeof chatModels>[number]): ComposerModelChoice => ({
    id: model.id, modelId: model.modelId, label: model.label, providerId: model.providerId, providerLabel: model.provider,
    icon: brands[model.providerId] ? <BrandMark brandId={brands[model.providerId]} size={16} label={model.provider} /> : undefined,
  });
  return <ComposerModelPicker value={selection.id} inherited={!modelId} onSelect={onSelect}
    selected={selection.model ? toChoice(selection.model) : undefined}
    unavailableReason={selection.unavailable ? copy[`chat.model.unavailable.${selection.unavailable}`] : undefined}
    choices={chatModels(catalog.providers).filter(model => model.usable).map(toChoice)}
    labels={{ select: copy['chat.model.select'], search: copy['chat.model.search'],
      empty: copy['chat.model.empty'], inherit: copy['chat.model.followDefault'],
      inheritedSelection: model => copy['chat.model.inheritedSelection'].replace('{{model}}', model) }} />;
}
