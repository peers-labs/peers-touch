import type { AvailableModel, ExecutionSelection } from '../services/desktop_api';

export type TopicModelUnavailableReason = 'unset' | 'partial' | 'missing' | 'disabled' | 'ambiguous';

export interface TopicModelSelection {
  modelId: string;
  providerId: string;
  inherited: boolean;
  // True when no Topic override and no account default identity existed and
  // the composer substituted the first enabled catalog entry. The identity is
  // not persisted, but send/capability projection must still pin it explicitly
  // because Station has no account default to fall back to.
  fallback?: boolean;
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
    && (left?.target_id ?? '') === (right?.target_id ?? ''));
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
  fallbackToFirstEnabled = false,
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
    // Proto3 omits empty optional fields. Normalize only that representation;
    // missing or conflicting record identity cannot be repaired by a name.
    const matches = models.filter((model) =>
      sameExecutionSelection(model.execution_selection, executionSelection));
    if (!matches.length) return { ...selection, unavailableReason: 'missing' };
    if (matches.length !== 1) return { ...selection, unavailableReason: 'ambiguous' };
    selection.providerId = matches[0].provider_id;
    if (!matches[0].enabled) return { ...selection, unavailableReason: 'disabled' };
    return selection;
  }
  const modelId = (inherited ? defaultModel : overrideModel).trim();
  const providerId = (inherited ? defaultProvider : overrideProvider).trim();
  const selection: TopicModelSelection = { modelId, providerId, inherited };
  if (!modelId && !providerId) {
    // A missing account default must not block the composer when the catalog
    // already exposes usable models: present the first enabled entry as the
    // tentative choice. Explicit but broken identities keep their errors.
    if (fallbackToFirstEnabled) {
      const firstEnabled = models.find((model) => model.enabled);
      if (firstEnabled) {
        return {
          modelId: firstEnabled.id,
          providerId: firstEnabled.provider_id,
          inherited: true,
          fallback: true,
          executionSelection: firstEnabled.execution_selection,
        };
      }
    }
    return { ...selection, unavailableReason: 'unset' };
  }
  if (!modelId || !providerId) return { ...selection, unavailableReason: 'partial' };
  const matches = models.filter((model) => {
    if (model.id !== modelId) return false;
    if (model.provider_id === providerId) return true;
    const candidate = model.execution_selection;
    return candidate?.kind === 1 && candidate.record_id === providerId
      && candidate.model_id === modelId && !candidate.target_id;
  });
  if (!matches.length) return { ...selection, unavailableReason: 'missing' };
  if (matches.length !== 1) return { ...selection, unavailableReason: 'ambiguous' };
  if (!matches[0].enabled) return { ...selection, unavailableReason: 'disabled' };
  // A legacy UUID address is reconciled only through Station's exact record.
  if (matches[0].provider_id !== providerId) {
    selection.providerId = matches[0].provider_id;
    selection.executionSelection = matches[0].execution_selection;
  }
  return selection;
}
