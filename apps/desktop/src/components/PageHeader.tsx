import type { ReactNode } from 'react';
import { Flex } from '@peers-touch/ui';
import { WindowDragRegion } from './shell/WindowDragRegion';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  extra?: ReactNode;
}

export function PageHeader({ title, subtitle, icon, actions, extra }: PageHeaderProps) {
  return (
    <WindowDragRegion><Flex
      direction="row"
      align="center"
      justify="space-between"
      style={{
        padding: '16px 24px',
        borderBottom: '1px solid var(--pt-border)',
        flexShrink: 0,
        minHeight: 64,
      }}
    >
      <Flex direction="row" align="center" gap={10}>
        {icon}
        <Flex gap={2}>
          <h4
            style={{
              margin: 0,
              fontSize: 20,
              fontWeight: 600,
              lineHeight: 1.3,
              color: 'var(--pt-text)',
            }}
          >
            {title}
          </h4>
          {subtitle && (
            <span style={{ fontSize: 13, color: 'var(--pt-secondary)' }}>{subtitle}</span>
          )}
        </Flex>
      </Flex>
      <WindowDragRegion mode="none"><Flex direction="row" gap={12} align="center" style={{ flexShrink: 0 }}>
        {extra}
        {actions}
      </Flex></WindowDragRegion>
    </Flex></WindowDragRegion>
  );
}
