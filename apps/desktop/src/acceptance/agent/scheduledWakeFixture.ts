import { api } from '../../services/desktop_api';
import { reconcileRuntime } from '../../kernel/runtime';
import { CapabilityApprovalPolicy } from '../../gen/proto/domain/agent/capability_pb';

/** Namespaced setup only. Native actions and Station readback own assertions. */
export async function prepareScheduledWakeFixture(input: { agentId: string; sampleId: string }) {
  const agent = await api.getAgent(input.agentId);
  if (!input.sampleId || agent.title !== `Profile ${input.sampleId}`) {
    throw new Error('agent.acceptance.scheduledFixtureScopeMismatch');
  }
  const inventory = await api.listCapabilityManifestInventory();
  const bindings = await api.listAgentCapabilityBindings(agent.id);
  if (bindings.some(binding => binding.enabled && !binding.tombstonedAt)) {
    throw new Error('agent.acceptance.scheduledFixtureBindingConflict');
  }
  const prepared = [];
  for (const toolName of ['scheduled_job.create', 'scheduled_job.list', 'scheduled_job.update',
    'scheduled_job.cancel', 'scheduled_job.trigger']) {
    const manifest = inventory.manifests.find(row => row.sourceInstanceId === toolName);
    if (!manifest) throw new Error('agent.acceptance.scheduledFixtureManifestMissing');
    prepared.push(await api.upsertAgentCapabilityBinding({
      agentId: agent.id, capabilityId: manifest.capabilityId, capabilityVersion: manifest.version,
      enabled: true, approvalPolicy: CapabilityApprovalPolicy.MANUAL, expectedAgentVersion: agent.version,
    }, 0n, `scheduled-wake:${input.sampleId}:${toolName}`));
  }
  await reconcileRuntime('agent-capability', 'scheduled-wake-fixture');
  return { agentId: agent.id, bindings: prepared };
}
