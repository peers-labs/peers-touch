import { useCallback } from 'react';
import { toast } from '@lobehub/ui';
import { useAgentStore } from '../store/agent';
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
  const defaultModel = useAgentStore((state) => state.defaultModel);
  const defaultProvider = useAgentStore((state) => state.defaultProviderId);
  const defaultExecution = useAgentStore((state) => state.defaultExecutionSelection);
  const selection = resolveTopicModelSelection(
    models, topic?.model_override || '', topic?.provider_override || '',
    defaultModel, defaultProvider,
    topic?.execution_selection, defaultExecution,
  );
  const setSelectedModel = useCallback((model: string, provider = '') => {
    const candidates = models.filter((item) => item.id === model && item.provider_id === provider);
    const execution = candidates.length === 1 ? candidates[0].execution_selection : undefined;
    void useAgentTopicStore.getState().setTopicModel(key, model, provider, execution)
      .catch((error: unknown) => {
        log.error('agentTopics', 'Failed to persist Topic model selection', {
          key, error: String(error),
        });
        useAgentStore.setState({ error: String(error) });
        toast.error(error instanceof Error ? error.message : String(error));
      });
  }, [key, models]);
  return {
    selectedModel: selection.modelId,
    selectedProviderId: selection.providerId,
    inherited: selection.inherited,
    unavailableReason: selection.unavailableReason,
    executionSelection: selection.executionSelection,
    setSelectedModel,
  };
}
