import { useCallback } from 'react';
import { useAgentStore } from '../store/agent';
import { notifyError } from '../ui/feedback';
import { resolveTopicModelSelection } from '../utils/topicModelSelection';
import { useAgentTopicStore } from '../store/agentTopics';
import { useChatStore } from '../store/chat';
import { log } from '../utils/logger';

/** Settings owns defaults; the selected Topic owns an optional composite override. */
export function useTopicModel() {
  const key = useChatStore((state) => state.currentSessionKey);
  const topic = useAgentTopicStore((state) => Object.values(state.topicsByAgentId)
    .flat().find((item) => item.key === key));
  const models = useAgentStore((state) => state.availableModels);
  const modelsLoaded = useAgentStore((state) => state.modelsLoaded);
  const modelsLoading = useAgentStore((state) => state.modelsLoading);
  const defaultModel = useAgentStore((state) => state.defaultModel);
  const defaultProvider = useAgentStore((state) => state.defaultProviderId);
  const defaultExecution = useAgentStore((state) => state.defaultExecutionSelection);
  const selection = resolveTopicModelSelection(
    models, topic?.model_override || '', topic?.provider_override || '',
    defaultModel, defaultProvider,
    topic?.execution_selection, defaultExecution,
    true,
  );
  // While the catalog/default load is in flight the empty store is not proof
  // that the selection is unavailable; keep the composer quiet until settle.
  const modelsPending = !modelsLoaded || modelsLoading;
  const unavailableReason = modelsPending ? undefined : selection.unavailableReason;
  const setSelectedModel = useCallback((model: string, provider = '') => {
    const candidates = models.filter((item) => item.id === model && item.provider_id === provider);
    const execution = candidates.length === 1 ? candidates[0].execution_selection : undefined;
    void useAgentTopicStore.getState().setTopicModel(key, model, provider, execution)
      .catch((error: unknown) => {
        log.error('agentTopics', 'Failed to persist Topic model selection', {
          key, error: String(error),
        });
        useAgentStore.setState({ error: String(error) });
        notifyError(error instanceof Error ? error.message : String(error));
      });
  }, [key, models]);
  return {
    selectedModel: selection.modelId,
    selectedProviderId: selection.providerId,
    // The catalog fallback is a concrete tentative choice, not an inherited
    // account default; render the picker without the inherited treatment.
    inherited: selection.inherited && !selection.fallback,
    fallback: Boolean(selection.fallback),
    modelsPending,
    unavailableReason,
    executionSelection: selection.executionSelection,
    setSelectedModel,
  };
}
