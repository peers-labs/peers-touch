import { ComposerModelPicker, type ComposerModelChoice } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import type { AvailableModel } from '../../services/desktop_api';
import { ProviderIcon } from '../settings/ProviderIcon';

const choiceKey = (model: AvailableModel) => JSON.stringify([model.provider_id || '', model.id]);

export function AgentModelPicker({ models, modelId, providerId, inherited, unavailableReason, open, onOpenChange, onSelect }: {
  models: readonly AvailableModel[];
  modelId: string;
  providerId: string;
  inherited: boolean;
  unavailableReason: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (modelId: string, providerId: string) => void;
}) {
  const { t } = useTranslation('chat');
  const toChoice = (model: AvailableModel): ComposerModelChoice => ({
    id: choiceKey(model), modelId: model.id, label: model.display_name || model.id,
    providerId: model.provider_id || '', providerLabel: model.provider_name || model.provider_id || '',
    icon: <ProviderIcon providerId={model.provider_id || ''} providerName={model.provider_name} size={16} />,
  });
  const selected = models.find(model => model.id === modelId && (!providerId || model.provider_id === providerId));
  return <ComposerModelPicker choices={models.filter(model => model.enabled).map(toChoice)}
    value={selected ? choiceKey(selected) : JSON.stringify([providerId, modelId])}
    selected={selected ? toChoice(selected) : { id: modelId, modelId, label: modelId || t('chat.model.select'), providerId, providerLabel: providerId }}
    inherited={inherited} open={open} onOpenChange={onOpenChange}
    unavailableReason={unavailableReason ? t(`chat.model.unavailable.${unavailableReason}`) : undefined}
    onSelect={id => {
      if (!id) { onSelect('', ''); return; }
      const model = models.find(item => choiceKey(item) === id && item.enabled);
      if (model) onSelect(model.id, model.provider_id);
    }}
    labels={{ select: t('chat.model.select'), search: t('chat.model.search'),
      empty: t('chat.model.empty'), inherit: t('chat.model.followDefault'),
      inheritedSelection: model => t('chat.model.inheritedSelection', { model }) }} />;
}
