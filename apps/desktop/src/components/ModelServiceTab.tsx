// Settings renders the account default owned by Station and the Provider store.
import { useMemo } from 'react';
import { Alert, Button, Flex, Spin, Text } from '@peers-touch/ui';
import type { ModelRef } from '../services/desktop_api';
import { ModelSelect } from './ModelSelect';
import { SettingsContainer, SettingsSection, SettingsRow } from './settings/SettingsLayout';
import { Brain } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAgentStore } from '../store/agent';
import { useActiveProviderSlice } from './settings/useActiveSettingsStores';
import { resolveTopicModelSelection } from '../utils/topicModelSelection';

import { notifyError } from '../ui/feedback';

export function ModelServiceTab() {
  const { t } = useTranslation('provider');
  const { runtimeDefault, setRuntimeDefault, defaultStatus, defaultSaving, loadRuntimeDefault } = useActiveProviderSlice((s) => ({
    runtimeDefault: s.runtimeDefault, setRuntimeDefault: s.setRuntimeDefault,
    defaultStatus: s.defaultStatus, defaultSaving: s.defaultSaving, loadRuntimeDefault: s.loadRuntimeDefault,
  }));
  const availableModels = useAgentStore((state) => state.availableModels);
  const selection = runtimeDefault ? resolveTopicModelSelection(
    availableModels, '', '', runtimeDefault.modelId, runtimeDefault.providerId,
    undefined, runtimeDefault.executionSelection,
  ) : undefined;
  const ref = selection
    ? { provider: selection.providerId, model: selection.modelId } : undefined;
  const models = useMemo(() => availableModels.filter(
    (model) => model.enabled && (!model.type || model.type === 'chat'),
  ), [availableModels]);
  const handleDefaultChange = async (ref: ModelRef) => {
    try { await setRuntimeDefault(ref.provider, ref.model); }
    catch { notifyError(t('provider.modelService.failedToSave')); }
  };

  if (defaultStatus === 'idle' || defaultStatus === 'loading') {
    return (
      <SettingsContainer>
        <SettingsSection title={t('provider.modelService.title')}>
          <Flex align="center" gap={8} style={{ paddingBlock: 24 }}>
            <Spin />
            <Text tone="secondary">{t('provider.modelService.loading')}</Text>
          </Flex>
        </SettingsSection>
      </SettingsContainer>
    );
  }

  const noModels = models.length === 0;
  const isInvalid = Boolean(selection?.unavailableReason) || (ref?.model && !models.some(
    (model) => model.provider_id === ref.provider && model.id === ref.model,
  ));

  return (
    <SettingsContainer>
      <SettingsSection icon={<Brain size={15} />} title={t('provider.modelService.title')} subtitle={t('provider.modelService.desc')}>
      {defaultStatus === 'error' && <Flex gap={8}>
        <Text role="alert" tone="secondary">{t('provider.modelService.defaultLoadFailed')}</Text>
        <Button actionId="model-default-retry" onActivate={() => void loadRuntimeDefault()}>{t('provider.menu.retry')}</Button>
      </Flex>}
      {defaultSaving && <Text role="status" tone="secondary">{t('provider.modelService.saving')}</Text>}

      {noModels && (
        <Alert
          tone="warning"
          variant="inline"
          title={t('provider.modelService.noModels')}
          description={t('provider.modelService.noModelsDesc')}
        />
      )}

        <SettingsRow
          label={t('provider.modelService.slot.default.title')}
          description={t('provider.modelService.slot.default.desc')}
        >
          <Flex align="flex-end" gap={4}>
                <ModelSelect
                  className="pt-model-service-default-select"
                  value={ref}
                  onChange={(next) => {
                    if (next) void handleDefaultChange(next);
                  }}
                  models={models}
                  allowClear={false}
                  showWarning={!!isInvalid}
                  style={{ width: 280, maxWidth: '100%' }}
                  disabled={noModels || defaultSaving || defaultStatus !== 'ready'}
                />
              {isInvalid && (
                <Text tone="warning" style={{ fontSize: 12 }}>
                  {t('provider.modelService.modelInvalid')}
                </Text>
              )}
          </Flex>
        </SettingsRow>
      </SettingsSection>
    </SettingsContainer>
  );
}
