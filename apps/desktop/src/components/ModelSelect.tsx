import { useMemo } from 'react';
import { Select, Text } from '@peers-touch/ui';
import { ProviderIcon } from './settings/ProviderIcon';
import type { AvailableModel, ModelRef } from '../services/desktop_api';
import { useTranslation } from 'react-i18next';
import {
  availableModelIdentityKey,
  findAvailableModel,
  modelIdentityKey,
  parseModelIdentityKey,
} from '../utils/modelIdentity';

interface ModelSelectProps {
  models: AvailableModel[];
  value?: ModelRef;
  onChange?: (model?: ModelRef) => void;
  className?: string;
  placeholder?: string;
  style?: React.CSSProperties;
  size?: 'small' | 'middle' | 'large';
  allowClear?: boolean;
  showWarning?: boolean;
  disabled?: boolean;
}

export function ModelSelect({
  models,
  value,
  onChange,
  className,
  placeholder,
  style,
  size = 'middle',
  allowClear = true,
  showWarning: _showWarning,
  disabled,
}: ModelSelectProps) {
  const { t } = useTranslation('provider');
  const effectivePlaceholder = placeholder ?? t('provider.modelSelect.placeholder');

  const options = useMemo(() => {
    const groups = new Map<string, AvailableModel[]>();
    for (const m of models) {
      if (!m.enabled) continue;
      const key = m.provider_name || m.provider_id || 'Other';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(m);
    }

    return Array.from(groups.entries()).flatMap(([provider, items]) =>
      items.map((m) => {
        // Station's native CLI directory represents the adapter's unspecified
        // default with an empty model id. Current deployed builds name that
        // sentinel with the provider display name ("TRAE CLI"), which duplicates
        // the group header. Keep the contract option (it saves modelId="") but
        // give the sentinel a localized label unless the directory supplied a
        // distinct display name.
        const providerLabel = m.provider_name || m.provider_id || '';
        const directoryName = m.display_name || m.id;
        const labelName = !m.id && (!directoryName || directoryName === providerLabel)
          ? t('provider.modelSelect.cliAccountDefault')
          : directoryName;
        return {
          value: availableModelIdentityKey(m),
          groupLabel: provider,
          searchText: [m.id, m.display_name, m.provider_id, m.provider_name]
            .filter(Boolean)
            .join(' '),
          attributes: {
            className: 'pt-model-select-option',
            'data-pt-model-provider': m.provider_id,
            'data-pt-model-id': m.id,
          } as Record<string, string>,
          label: (
            <span className="sc-model-select-label">
              <ProviderIcon providerId={m.provider_id || ''} providerName={m.provider_name} size={16} />
              <span className="sc-model-select-name" style={{ fontSize: 13 }}>{labelName}</span>
              {m.vision && (
                <Text className="sc-model-select-vision" tone="secondary" style={{ fontSize: 10 }}>
                  {t('provider.modelSelect.vision')}
                </Text>
              )}
            </span>
          ),
        };
      }),
    );
  }, [models, t]);

  const selectedKey = value?.provider && (value.model || findAvailableModel(models, value))
    ? modelIdentityKey(value.provider, value.model)
    : undefined;

  return (
    <Select<string>
      className={className}
      value={selectedKey}
      onValueChange={(next) => {
        if (typeof next !== 'string') {
          onChange?.(undefined);
          return;
        }
        onChange?.(parseModelIdentityKey(next, models));
      }}
      placeholder={effectivePlaceholder}
      searchPlaceholder={t('provider.modelSelect.searchPlaceholder')}
      emptyLabel={t('provider.modelSelect.noMatch')}
      style={{ minWidth: 200, ...style }}
      density={size === 'small' ? 'compact' : 'normal'}
      clearable={allowClear}
      disabled={disabled}
      searchable
      options={options}
    />
  );
}
