import type { AvailableModel, ExecutionSelection } from '../services/desktop_api';

export type TopicModelUnavailableReason = 'unset' | 'partial' | 'missing' | 'disabled' | 'ambiguous';

export interface TopicModelSelection {
  modelId: string;
  providerId: string;
  inherited: boolean;
  unavailableReason?: TopicModelUnavailableReason;
  executionSelection?: ExecutionSelection;
}

export function sameExecutionSelection(
  left?: ExecutionSelection,
  right?: ExecutionSelection,
): boolean {
  return left === right || (Boolean(left) && Boolean(right)
    && left?.kind === right?.kind
    && left?.record_id === right?.record_id
    && left?.model_id === right?.model_id
    && left?.target_id === right?.target_id);
}

/** Topic/default identity is authoritative even when its catalog entry is unavailable. */
export function resolveTopicModelSelection(
  models: AvailableModel[],
  overrideModel: string,
  overrideProvider: string,
  defaultModel: string,
  defaultProvider: string,
  overrideExecution?: ExecutionSelection,
  defaultExecution?: ExecutionSelection,
): TopicModelSelection {
  const inherited = !overrideExecution && !overrideModel.trim() && !overrideProvider.trim();
  const executionSelection = inherited ? defaultExecution : overrideExecution;
  if (executionSelection) {
    const selection: TopicModelSelection = {
      modelId: executionSelection.model_id,
      providerId: inherited ? defaultProvider.trim() : overrideProvider.trim(),
      inherited,
      executionSelection,
    };
    if ((executionSelection.kind !== 1 && executionSelection.kind !== 2) ||
      !executionSelection.record_id ||
      (executionSelection.kind === 1 && (!selection.modelId || executionSelection.target_id)) ||
      (executionSelection.kind === 2 && !executionSelection.target_id)) {
      return { ...selection, unavailableReason: 'partial' };
    }
    const matches = models.filter((model) => {
      const candidate = model.execution_selection;
      return candidate?.kind === executionSelection.kind
        && candidate.record_id === executionSelection.record_id
        && candidate.model_id === executionSelection.model_id
        && candidate.target_id === executionSelection.target_id;
    });
    if (!matches.length) return { ...selection, unavailableReason: 'missing' };
    if (matches.length !== 1) return { ...selection, unavailableReason: 'ambiguous' };
    selection.providerId = matches[0].provider_id;
    if (!matches[0].enabled) return { ...selection, unavailableReason: 'disabled' };
    return selection;
  }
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
