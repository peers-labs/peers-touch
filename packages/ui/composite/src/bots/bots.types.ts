import type { ReactNode } from 'react';

export interface BotRegistryItem {
  botPtid: string;
  name: string;
  state: number;
  publishingId: string;
  rateLimitPerMinute: number;
  agentBinding?: { agentId: string; enabled: boolean; version: number } | null;
}

export type BotAction =
  | 'create-open' | 'create-close' | 'create-submit' | 'pick-avatar'
  | 'credential-close' | 'rotate-open' | 'rotate-close' | 'rotate-submit'
  | 'enable' | 'disable' | 'revoke' | 'avatar'
  | 'bind-open' | 'bind-close' | 'bind-save' | 'unbind' | 'retry' | 'agents-retry' | 'binding-reload';

export interface BotsModel {
  scopeKey?: string | number;
  bots: readonly BotRegistryItem[];
  loading: boolean;
  error: string | null;
  busyPtid: string | null;
  createOpen: boolean;
  name: string;
  avatarName: string;
  creating: boolean;
  credential: { secret: string; ingressUrl?: string; rotated?: boolean } | null;
  rotatingBot: BotRegistryItem | null;
  bindingBot: BotRegistryItem | null;
  agents: readonly { id: string; name: string; title?: string }[];
  draftAgentId: string;
  draftEnabled: boolean;
  bindingSaving: boolean;
  bindingError?: string | null;
  agentsLoading?: boolean;
  agentsError?: string | null;
}

export interface BotsSurfaceProps {
  model: BotsModel;
  locale: 'zh' | 'en';
  intents: {
    onAction: (action: BotAction, botPtid?: string) => unknown | Promise<unknown>;
    onName: (name: string) => void;
    onAgentId: (id: string) => void;
    onBindingEnabled: (enabled: boolean) => void;
  };
  /** Native identity/assets stay at their owner; the shared surface places them. */
  renderAvatar?: (bot: BotRegistryItem) => ReactNode;
  renderAvatarPicker?: (bot: BotRegistryItem) => ReactNode;
  draftAvatar?: ReactNode;
  /** A public chooser trigger supplied by the host's native/browser picker. */
  avatarPicker?: ReactNode;
}
