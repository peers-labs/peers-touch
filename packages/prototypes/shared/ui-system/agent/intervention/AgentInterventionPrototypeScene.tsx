import { AgentInterventionPrototype } from './AgentInterventionPrototype';
import { buildScenario, type RuntimeId, type ScenarioId } from './fixtures';

const SCENARIOS: ScenarioId[] = ['write', 'edit', 'shell', 'outofroot', 'blacklist', 'batch'];

function readScenario(): ScenarioId {
  const value = new URLSearchParams(window.location.search).get('scenario');
  return (SCENARIOS as string[]).includes(value ?? '') ? (value as ScenarioId) : 'write';
}

/**
 * Review scene for the promoted `agent-intervention` composite (CAS prototype
 * host). It renders the actual shared composite through its thin adapter; the
 * original P0 `ToolPermissionScene` stays available at `?surface=tool-permission`.
 * This scene is additive and never replaces that dual-stack specimen.
 */
export function AgentInterventionPrototypeScene() {
  const params = new URLSearchParams(window.location.search);
  const scenario = readScenario();
  const runtime: RuntimeId = params.get('runtime') === 'cli' ? 'cli' : 'dm';
  const batchSize = Number(params.get('batch') ?? 3) || 3;
  const lang = params.get('lang') === 'en' ? 'en' : 'zh';
  const fixture = buildScenario(scenario, runtime, batchSize);

  return (
    <div data-pt-agent-intervention-scene>
      <AgentInterventionPrototype
        request={fixture.requests[0]}
        mode={fixture.mode}
        lang={lang}
        onDecision={() => undefined}
      />
    </div>
  );
}
