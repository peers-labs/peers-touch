import { MobileAgentSurface } from '@peers-touch/ui-composite';
import type { CompositeTranslate, MobileAgentAction, MobileAgentModel } from '@peers-touch/ui-composite';
import { mobileErrorKey, translateMobileError, useMobileI18n } from '../../app/mobileI18n';

/** Real runtime projection and commands; shared UI owns all rendered elements. */
export function AgentPresentation({ model, dispatch, onFilesPicked, onPickMaterial }: {
  model: MobileAgentModel;
  dispatch: (action: MobileAgentAction) => void;
  onFilesPicked: (files: File[]) => void;
  onPickMaterial: (capability: 'photo_library' | 'camera' | 'document') => void;
}) {
  const { t } = useMobileI18n();
  const translate: CompositeTranslate = (key, options) =>
    t(key, options as Record<string, string | number> | undefined);
  const error = mobileErrorKey(model.error) ? translateMobileError(t, model.error, 'mobile.agent.requestFailed') : model.error;
  const files = (items: MobileAgentModel['topics'][number]['attachments']) => items.map(item => ({
    ...item, reason: item.reason && mobileErrorKey(item.reason) ? translateMobileError(t, item.reason, 'mobile.agent.materialUnknown') : item.reason,
  }));
  const topics = model.topics.map(topic => ({ ...topic, attachments: files(topic.attachments),
    queueEdit: topic.queueEdit ? { ...topic.queueEdit, draft: { ...topic.queueEdit.draft, attachments: files(topic.queueEdit.draft.attachments) } } : undefined }));
  const searchResults = model.searchResults ? { ...model.searchResults,
    error: model.searchResults.error ? translateMobileError(t, model.searchResults.error, 'mobile.agent.searchFailed') : '' } : undefined;
  return <MobileAgentSurface model={{ ...model, topics, error, searchResults }} dispatch={dispatch} onFilesPicked={onFilesPicked}
    onPickMaterial={onPickMaterial} t={translate} />;
}
