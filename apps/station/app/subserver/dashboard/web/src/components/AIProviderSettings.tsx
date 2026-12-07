import type { Provider } from '../api/ai';
import { UIProvider } from '@peers-touch/ui';
import { AIProviderSettingsAdapter } from './AIProviderSettingsAdapter';

export default function AIProviderSettings({ provider }: { provider: Provider }) {
  return <UIProvider theme="light">
    <AIProviderSettingsAdapter key={provider.record_id || provider.id} provider={provider} />
  </UIProvider>;
}
