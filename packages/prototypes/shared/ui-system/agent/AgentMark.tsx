import { Avatar } from '@peers-touch/ui';
import type { AgentRecord } from './types';

type AgentIdentity = Pick<AgentRecord, 'name' | 'avatarMode' | 'avatarValue'>;

/**
 * One identity tile for an agent across the new task/agents rails and the
 * new-task picker. Uses the base {@link Avatar} directly so the seeded glyph
 * wins: initial/emoji modes render `avatarValue` (小派's "P", runner's 🛠️,
 * R/V), image mode uses it as the source. The agent-specific `AgentAvatar`
 * hard-codes a bot fallback that takes precedence over children, which would
 * hide these glyphs; we do not change that shared contract here.
 */
export function AgentMark({ agent, size = 18 }: { agent: AgentIdentity; size?: number }) {
  if (agent.avatarMode === 'image') {
    return <Avatar name={agent.name} source={agent.avatarValue} size={size} data-identity="agent" />;
  }
  return (
    <Avatar name={agent.name} size={size} data-identity="agent">
      {agent.avatarValue || undefined}
    </Avatar>
  );
}
