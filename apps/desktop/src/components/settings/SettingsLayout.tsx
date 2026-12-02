import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import { PAGE_WIDTH_TIERS, type PageWidthTier } from '../../layout/pageWidth';

/**
 * North-star settings layout primitives.
 *
 * The shared settings skeleton owns no antd/lobehub chrome anymore: geometry
 * and tonal steps come from @peers-touch/ui tokens via the sc-settings-*
 * classes in ui/northstar.css, matching the prototype grouped-card grammar
 * (white cards on the paper floor, plain-text titles, hairlines inside the
 * card only). The exported prop contract is unchanged so section components
 * migrate independently.
 */

interface SettingsContainerProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  /** Forms and reading stay bounded; management and consoles use wider tiers. */
  tier?: PageWidthTier;
  style?: CSSProperties;
}

export function SettingsContainer({
  children,
  tier = 'narrow',
  style,
  className = '',
  ...props
}: SettingsContainerProps) {
  return (
    <div
      {...props}
      className={`sc-settings-column${className ? ` ${className}` : ''}`}
      data-pt-settings-column={tier}
      style={{ '--pt-settings-column-width': `${PAGE_WIDTH_TIERS[tier]}px`, ...style } as CSSProperties}
    >
      {children}
    </div>
  );
}

interface SettingsSectionProps {
  icon?: ReactNode;
  title: string;
  subtitle?: string;
  extra?: ReactNode;
  children: ReactNode;
  style?: CSSProperties;
}

interface SettingsPanelHeaderProps {
  icon: ReactNode;
  title: string;
  subtitle?: string;
  extra?: ReactNode;
  actions?: ReactNode;
}

export function SettingsPanelHeader({
  icon,
  title,
  subtitle,
  extra,
  actions,
}: SettingsPanelHeaderProps) {
  return (
    <div className="sc-panel-header">
      <div className="sc-panel-header__main">
        <div className="sc-panel-header__title-row">
          <span className="sc-panel-header__icon">{icon}</span>
          <h4 className="sc-panel-header__title">{title}</h4>
          {extra}
        </div>
        {subtitle && (
          <span className="sc-panel-header__subtitle">{subtitle}</span>
        )}
      </div>
      {actions && (
        <div className="sc-panel-header__actions">
          {actions}
        </div>
      )}
    </div>
  );
}

export function SettingsSection({
  icon,
  title,
  subtitle,
  extra,
  children,
  style,
}: SettingsSectionProps) {
  return (
    <section className="sc-settings-section" style={style}>
      <div className="sc-settings-section__head">
        <div className="sc-settings-section__id">
          <h2 className="sc-settings-section__title">
            {icon ? <span className="sc-settings-section__icon">{icon}</span> : null}
            {title}
          </h2>
          {subtitle && <p className="sc-settings-section__subtitle">{subtitle}</p>}
        </div>
        {extra && <div className="sc-settings-section__extra">{extra}</div>}
      </div>
      {/* One paper surface holds related rows; only rows own inner hairlines. */}
      <div className="sc-settings-card">{children}</div>
    </section>
  );
}

interface SettingsItemCardProps {
  children: ReactNode;
  style?: CSSProperties;
}

/**
 * A content block inside a section shares its paper surface. Nesting does not
 * create another border or material layer.
 */
export function SettingsItemCard({ children, style }: SettingsItemCardProps) {
  return (
    <div className="sc-settings-item-card" style={style}>
      {children}
    </div>
  );
}

interface SettingsRowProps {
  label: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  vertical?: boolean;
  style?: CSSProperties;
}

export function SettingsRow({
  label,
  description,
  children,
  vertical,
  style,
}: SettingsRowProps) {
  if (vertical) {
    return (
      <div className="sc-settings-row sc-settings-row--vertical" style={style}>
        <span className="sc-settings-row__label-group">
          <span className="sc-settings-row__label">{label}</span>
          {description && (
            <span className="sc-settings-row__description">{description}</span>
          )}
        </span>
        {children}
      </div>
    );
  }

  return (
    <div className="sc-settings-row" style={style}>
      <span className="sc-settings-row__label-group">
        <span className="sc-settings-row__label">{label}</span>
        {description && (
          <span className="sc-settings-row__description">{description}</span>
        )}
      </span>
      <span className="sc-settings-row__control">{children}</span>
    </div>
  );
}
