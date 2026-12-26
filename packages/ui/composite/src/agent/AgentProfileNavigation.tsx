import type { ReactNode } from 'react';
import { Tabs } from '@peers-touch/ui';
import './agent-profile-navigation.css';

export type AgentProfileSection = 'identity' | 'extensions';

export interface AgentProfileNavigationProps {
  label: string;
  sections: Record<AgentProfileSection, { label: string; content: ReactNode }>;
  value: AgentProfileSection;
  onValueChange: (section: AgentProfileSection) => void;
}

const sectionOrder = ['identity', 'extensions'] as const;

/** Navigation owns tab semantics; the host owns panel data and selection. */
export function AgentProfileNavigation({ label, sections, value, onValueChange }: AgentProfileNavigationProps) {
  return (
    <Tabs
      className="ptc-agent-profile-navigation"
      panelClassName="ptc-agent-profile-navigation__panel"
      tabListLabel={label}
      value={value}
      onValueChange={(id) => {
        if (id === 'identity' || id === 'extensions') onValueChange(id);
      }}
      items={sectionOrder.map((id) => ({
        id,
        label: <span data-pt-agent-profile-section={id}>{sections[id].label}</span>,
        content: sections[id].content,
      }))}
    />
  );
}
