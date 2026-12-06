import type { Provider } from '../api/ai';
import { AIProviderSettingsAdapter } from './AIProviderSettingsAdapter';

export default function AIProviderSettings({ provider }: { provider: Provider }) {
  return <AIProviderSettingsAdapter key={provider.record_id || provider.id} provider={provider} />;
}
