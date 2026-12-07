import type { CommandInspection } from '@peers-touch/ui';
import {
  AgentCommandCapabilityKind,
  CapabilityReadinessState,
  type AgentCommandCapabilitySnapshot,
} from '../../gen/proto/domain/agent/capability_pb';
import type { AgentCommandCapabilityProjectionState } from '../../store/agentCapabilities';

export type LocalAgentCommand = 'help' | 'tools' | 'skills';

export function localAgentCommand(text: string): LocalAgentCommand | null {
  const match = /^\/(help|tools|skills)\s*$/.exec(text);
  return match ? match[1] as LocalAgentCommand : null;
}

export function projectCommandInspection(
  view: LocalAgentCommand,
  snapshot: AgentCommandCapabilitySnapshot | undefined,
  state: AgentCommandCapabilityProjectionState,
  translate: (key: string, options?: Record<string, string>) => string,
): CommandInspection {
  if (view === 'help') return {
    title: '/help',
    items: ['help', 'tools', 'skills', 'clear'].map(id => ({
      id, token: `/${id}`, disabled: true,
      description: translate(`chat.input.commands.command.${id}.description`),
    })),
  };
  const kind = view === 'skills' ? AgentCommandCapabilityKind.SKILL : AgentCommandCapabilityKind.TOOL;
  return {
    title: `/${view}`,
    snapshotId: snapshot?.snapshotId,
    snapshotLabel: snapshot?.snapshotId
      ? translate('chat.input.commands.snapshotVersion', { snapshot: snapshot.snapshotId })
      : translate('chat.input.commands.snapshotUnavailable'),
    state,
    stateLabel: translate(`chat.input.commands.state.${state}`),
    emptyText: translate(`chat.input.commands.empty.${view}`),
    items: (snapshot?.items ?? []).filter(item => item.kind === kind).map(item => ({
      id: item.capabilityId,
      token: item.displayMetadata?.name.trim() || item.sourceInstanceId || item.capabilityId,
      description: item.displayMetadata?.description || translate('chat.input.commands.noDescription'),
      version: item.capabilityVersion,
      disabled: state !== 'ready' || item.readiness !== CapabilityReadinessState.READY,
      reason: state !== 'ready' ? translate(`chat.input.commands.state.${state}`)
        : item.readiness !== CapabilityReadinessState.READY
          ? item.reasonCode || translate('chat.input.commands.state.unavailable') : undefined,
    })),
  };
}
