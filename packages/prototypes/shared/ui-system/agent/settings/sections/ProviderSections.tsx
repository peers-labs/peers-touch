/**
 * Providers + Models sections (end-user view).
 *
 * Connection administration — API keys, base URLs/commands, reachability
 * checks, provider/model provisioning — is owned by the Station dashboard.
 * The Agent client only consumes the catalog it receives and exposes what an
 * end user needs: enable/disable a provider and enable/disable its models,
 * plus choose the default model. No connection control data is rendered here.
 */
import { useState } from 'react';
import { Button, Flex, Icon, ScrollArea, Select, Switch, Tag, Text } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../../prefs';
import { SEED_PROVIDERS } from '../ai-settings-data';
import { SettingsRow, SettingsSection } from '../SettingsPrimitives';
import type { ModelKind, ProviderRecord } from '../types';

const MODEL_TONE: Record<ModelKind, 'info' | 'warning' | 'success'> = {
  chat: 'info',
  image: 'warning',
  embedding: 'success',
};

export function ProvidersSection() {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [providers, setProviders] = useState<readonly ProviderRecord[]>(SEED_PROVIDERS);
  const [selId, setSelId] = useState(SEED_PROVIDERS[0].id);

  const selected = providers.find(p => p.id === selId) ?? providers[0];

  const patch = (id: string, patchValue: Partial<ProviderRecord>) => {
    setProviders(list => list.map(item => (item.id === id ? { ...item, ...patchValue } : item)));
  };

  return (
    <Flex direction="row" gap={12} className="pa-providers" data-pt-ai-providers>
      <Flex direction="column" gap={4} className="pa-providers__list">
        <ScrollArea className="pa-providers__scroll">
          {providers.map(provider => (
            <Button
              key={provider.id}
              actionId={`ai.provider.select.${provider.id}`}
              emphasis="quiet"
              fullWidth
              className="pa-providers__item"
              aria-current={provider.id === selId ? 'page' : undefined}
              data-pt-provider={provider.id}
              onActivate={() => setSelId(provider.id)}
            >
              <Icon iconId="server" size={15} />
              <span className="pa-providers__name">{provider.name}</span>
              <span className="pa-providers__status" data-enabled={provider.enabled || undefined} aria-hidden="true" />
            </Button>
          ))}
        </ScrollArea>
      </Flex>

      <SettingsSection
        iconId="server"
        title={selected.name}
        showHeading={false}
        testId="provider-detail"
      >
        <SettingsRow label={t('agent.ai.providers.enabled')} description={t('agent.ai.providers.enabledDesc')}>
          <Switch checked={selected.enabled} label={t('agent.ai.providers.enabled')}
            onCheckedChange={checked => patch(selected.id, { enabled: checked })} />
        </SettingsRow>

        <Flex direction="column" gap={6} className="pa-providers__models">
          <Text strong>{t('agent.ai.providers.models')}</Text>
          {selected.models.map(model => (
            <Flex key={model.id} direction="row" align="center" gap={8} className="pa-providers__model-row">
              <span className="pa-providers__model-name">{model.name}</span>
              <Tag tone={MODEL_TONE[model.kind]}>{model.kind}</Tag>
              <span className="pa-wb-spacer" />
              <Switch checked={model.enabled} label={`${model.name} enabled`}
                availability={selected.enabled ? undefined
                  : { kind: 'disabled', reason: t('agent.ai.providers.enabled') }}
                onCheckedChange={checked => patch(selected.id, {
                  models: selected.models.map(m =>
                    m.id === model.id ? { ...m, enabled: checked } : m),
                })} />
            </Flex>
          ))}
        </Flex>
      </SettingsSection>
    </Flex>
  );
}

export function ModelsSection() {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const enabledProviders = SEED_PROVIDERS.filter(p => p.enabled);
  const options = enabledProviders.flatMap(p =>
    p.models.filter(m => m.enabled).map(m => ({
      value: m.id, label: `${p.name} · ${m.name}`,
    })));
  const [defaultModel, setDefaultModel] = useState(options[0]?.value ?? '');

  return (
    <SettingsSection iconId="brain" title={t('agent.ai.models.title')} showHeading={false} testId="models">
      <SettingsRow label={t('agent.ai.models.default')} description={t('agent.ai.models.subtitle')}>
        <Select
          aria-label={t('agent.ai.models.default')}
          value={defaultModel}
          options={options}
          onValueChange={value => setDefaultModel((Array.isArray(value) ? value[0] : value) ?? options[0]?.value ?? '')}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
