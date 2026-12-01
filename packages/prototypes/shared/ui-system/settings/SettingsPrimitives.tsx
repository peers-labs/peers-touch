/**
 * Settings primitives — north-star frame counterparts of the desktop
 * components/settings/SettingsLayout.tsx (Container/Section/Row/ItemCard).
 *
 * They compose the public ListSection/ListRow material and geometry.
 * Controls and values remain owned by the caller; this module defines no
 * parallel card, row, field or overlay appearance.
 */
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ListRow, ListSection } from '@peers-touch/ui';

export function SettingsSection({ icon: Icon, title, showHeading = true, subtitle, extra, toolbar, footer, children }: {
  icon?: LucideIcon;
  title: string;
  /** Omit a visible title already supplied by navigation; retain the region name. */
  showHeading?: boolean;
  subtitle?: string;
  extra?: ReactNode;
  toolbar?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <ListSection inset className="sk-settings-section" aria-label={title}
      title={showHeading ? title : undefined} description={subtitle}
      icon={showHeading && Icon ? <Icon size={15} strokeWidth={1.8} /> : undefined}
      toolbar={toolbar} actions={extra} footer={footer}>
      {children}
    </ListSection>
  );
}

export function SettingsRow({ label, description, children, vertical = false, className = '' }: {
  label: ReactNode;
  description?: string;
  children?: ReactNode;
  vertical?: boolean;
  /** Optional row-level modifier class for section-specific layout. */
  className?: string;
}) {
  return (
    <ListRow className={className} layout={vertical ? 'stacked' : 'row'}
      label={label} description={description} control={children} />
  );
}

export function SettingsItemCard({ children, onClick, active }: {
  children: ReactNode; onClick?: () => void; active?: boolean;
}) {
  return (
    <div
      className={`sk-settings-item${active ? ' is-active' : ''}`}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick
        ? event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onClick(); } }
        : undefined}
      style={onClick ? { cursor: 'pointer' } : undefined}
    >
      {children}
    </div>
  );
}
