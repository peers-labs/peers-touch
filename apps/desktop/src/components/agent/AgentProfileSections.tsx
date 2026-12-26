import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import type { AgentProfileSection } from '@peers-touch/ui-composite/agent';
import { AgentProfileNavigationSurface } from './AgentProfileNavigationSurface';

type Props = {
  identity: ReactNode;
  extensions: ReactNode;
  value: AgentProfileSection;
  onValueChange: (section: AgentProfileSection) => void;
};

/** Provides Desktop section names without owning document or extension state. */
export function AgentProfileSections({ identity, extensions, value, onValueChange }: Props) {
  const { t } = useTranslation('agent');
  return (
    <AgentProfileNavigationSurface
      label={t('agent.profile.sections')}
      sections={{
        identity: { label: t('agent.profile.section.identity'), content: identity },
        extensions: { label: t('agent.profile.tab.extensions'), content: extensions },
      }}
      value={value}
      onValueChange={onValueChange}
    />
  );
}
