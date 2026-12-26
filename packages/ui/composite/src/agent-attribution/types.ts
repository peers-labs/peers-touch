import type { ComponentProps } from 'react';
import { Icon } from '@peers-touch/ui';

export type AttributionIconId = ComponentProps<typeof Icon>['iconId'];

export type AttributionOutcome = 'included' | 'truncated' | 'omitted';
export type AttributionTone = 'success' | 'warning' | 'neutral';

export interface AgentAttributionChip {
  key: string;
  /** Locale kind key (skill/profile/memory/knowledge/attachment/tool). */
  kindKey: string;
  iconId: AttributionIconId;
  label: string;
  ariaLabel: string;
  actionId: string;
  count: number;
  outcome: 'included' | 'truncated';
  warning?: boolean;
}

export interface AgentAttributionDetail {
  key: string;
  kindKey: string;
  iconId: AttributionIconId;
  name: string;
  version?: string;
  reasonLabel: string;
  outcomeKey: AttributionOutcome;
  outcomeLabel: string;
  tone: AttributionTone;
}

export interface AgentAttributionLabels {
  sources: string;
  details: string;
  pinned: string;
}

export interface AgentAttributionSurfaceProps {
  turnId?: string;
  attemptId?: string;
  chips: AgentAttributionChip[];
  details: AgentAttributionDetail[];
  labels: AgentAttributionLabels;
  className?: string;
}
