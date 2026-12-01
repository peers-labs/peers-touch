import type { AvailableModel } from '../services/desktop_api';

export type TopicModelUnavailableReason = 'unset' | 'partial' | 'missing' | 'disabled' | 'ambiguous';

export interface TopicModelSelection {
  modelId: string;
  providerId: string;
  inherited: boolean;
  unavailableReason?: TopicModelUnavailableReason;
}

/** Topic/default identity is authoritative even when its catalog entry is unavailable. */
export function resolveTopicModelSelection(
  models: AvailableModel[],
  overrideModel: string,
  overrideProvider: string,
  defaultModel: string,
  defaultProvider: string,
): TopicModelSelection {
  const inherited = !overrideModel.trim() && !overrideProvider.trim();
  const modelId = (inherited ? defaultModel : overrideModel).trim();
  const providerId = (inherited ? defaultProvider : overrideProvider).trim();
  const selection: TopicModelSelection = { modelId, providerId, inherited };
  if (!modelId && !providerId) return { ...selection, unavailableReason: 'unset' };
  if (!modelId || !providerId) return { ...selection, unavailableReason: 'partial' };
  const matches = models.filter((model) => model.id === modelId && model.provider_id === providerId);
  if (!matches.length) return { ...selection, unavailableReason: 'missing' };
  if (matches.length !== 1) return { ...selection, unavailableReason: 'ambiguous' };
  if (!matches[0].enabled) return { ...selection, unavailableReason: 'disabled' };
  return selection;
}
