import { useRef } from 'react';
import { AIProviderSettingsSurface } from '@peers-touch/ui-composite/ai-provider-settings';
import { ai, type Provider } from '../api/ai';
import { useAIStore } from '../store/ai';
import { useControlPlaneAction } from '../hooks/useControlPlaneAction';
import { t } from '../i18n';

export function AIProviderSettingsAdapter({ provider }: { provider: Provider }) {
  const latest = useRef(provider);
  latest.current = provider;
  const credential = useAIStore((s) => s.credential);
  const refresh = useAIStore((s) => s.refresh);
  const operation = useControlPlaneAction(refresh);
  const current = () => operation.current() && latest.current.id === provider.id;
  return <AIProviderSettingsSurface provider={provider} credential={credential} actions={ai}
    busy={operation.busy} error={operation.error} setError={operation.setError}
    run={operation.run} current={current} t={t} />;
}
