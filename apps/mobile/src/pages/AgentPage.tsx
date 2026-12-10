import { AgentPresentation } from '../features/agent/AgentPresentation';
import { dispatchMobileAgent, pickMobileAgentMaterial, useMobileAgentView } from '../features/agent/agentViewStore';

export function AgentPage() {
  const model = useMobileAgentView();
  return <AgentPresentation model={model} dispatch={dispatchMobileAgent}
    onPickMaterial={pickMobileAgentMaterial}
    onFilesPicked={() => dispatchMobileAgent({ type: 'notice', value: '请在安装版使用系统选取器添加材料。' })} />;
}
