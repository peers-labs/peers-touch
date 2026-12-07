import { Workflow } from 'lucide-react';
import { AgentHooksPanel } from '../components/settings/AgentHooksPanel';
import { registerModule } from './registry';

registerModule({
  id: 'hooks',
  name: 'Hooks',
  icon: Workflow,
  settingsPanel: AgentHooksPanel,
  settingsEntry: { order: 47, label: 'Hooks', sectionHostPolicy: { cache: 'selected-only' } },
});
