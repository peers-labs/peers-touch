import type { HTMLAttributes, ReactNode } from 'react';

/**
 * List primitives — the flat settings/preferences surface.
 *
 * Why this exists in the library: settings-style pages across desktop,
 * mobile and the prototype were each hand-rolling section/row markup and
 * painting per-page boxes (tinted cards, bordered alerts, bordered select
 * triggers). The recurring visual result was generic SaaS chrome.
 *
 * Contract:
 *  - A ListSection owns a quiet heading (12px secondary; an icon is opt-in
 *    semantic chrome, never decoration) and a body of ListRows.
 *  - ListRows are FLAT: no background, no border box; separation is one
 *    full-bleed hairline between rows. The only sanctioned grouping chrome
 *    is `inset`, which puts one related block in a single well.
 *  - The row is a two-zone grid: meaning (label/description/icon) on the
 *    left, the owning control on the right. The control slot composes other
 *    primitives (Switch, ghost Select, Button); this file never re-styles
 *    them.
 */
export interface ListSectionProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** Optional group title. Omit for a single-card page whose subject is
      already carried by the page heading (avoids a duplicated title). */
  title?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  /**
   * Control aligned to the title's right edge in the OUTER heading row
   * (outside the inset well). Use for a section-scoped search/filter that must
   * sit beside the title. In-body actions use `actions`.
   */
  headingAction?: ReactNode;
  /** Wrap the rows in one subtle well (grouped, macOS-style). Default flat. */
  inset?: boolean;
  /** Filters/search and related actions share one in-body toolbar. */
  toolbar?: ReactNode;
  actions?: ReactNode;
  /** Trailing actions stay inside the well with library-owned edge insets. */
  footer?: ReactNode;
}
export function ListSection({ title, description, icon, headingAction, inset = false, toolbar, actions, footer, children, className = '', ...props }: ListSectionProps) {
  const hasHeading = title != null || description != null || icon != null || headingAction != null;
  return (
    <section {...props} className={`pt-list-section ${className}`} data-inset={inset || undefined} aria-label={props['aria-label'] ?? (typeof title === 'string' ? title : undefined)}>
      {hasHeading && (
        <header className="pt-list-heading" data-icon={icon ? true : undefined} data-has-action={headingAction != null || undefined}>
          {icon && <span className="pt-list-heading-icon" aria-hidden="true">{icon}</span>}
          <span className="pt-list-heading-text">
            {title != null && <h3>{title}</h3>}
            {description && <span className="pt-list-heading-desc">{description}</span>}
          </span>
          {headingAction != null && <span className="pt-list-heading-action">{headingAction}</span>}
        </header>
      )}
      <div className="pt-list-body">
        {(toolbar != null || actions != null) && <div className="pt-list-toolbar">
          {toolbar != null && <div className="pt-list-toolbar-main">{toolbar}</div>}
          {actions != null && <div className="pt-list-toolbar-actions">{actions}</div>}
        </div>}
        {children}
        {footer != null && <footer className="pt-list-footer">{footer}</footer>}
      </div>
    </section>
  );
}

export interface ListRowProps extends HTMLAttributes<HTMLDivElement> {
  label: ReactNode;
  description?: ReactNode;
  /** Optional leading identity or semantic icon; decorative use is forbidden. */
  icon?: ReactNode;
  /** Align a leading identity with the top of its text block. Default center. */
  iconAlign?: 'start' | 'center';
  /** The owning primitive: Switch, ghost Select, Button, Link, Tag … */
  control?: ReactNode;
  layout?: 'row' | 'stacked';
  /** Compact file/result rows retain their trailing counters in one line. */
  wrap?: 'auto' | 'never';
}
export function ListRow({ label, description, icon, iconAlign = 'center', control, children, layout = 'row', wrap = 'auto', className = '', ...props }: ListRowProps) {
  return (
    <div {...props} className={`pt-list-row ${className}`} data-layout={layout} data-wrap={wrap} data-icon-align={iconAlign}>
      <div className="pt-list-row-main">
        {icon && <span className="pt-list-row-icon" aria-hidden="true">{icon}</span>}
        <span className="pt-list-row-text">
          <span className="pt-list-row-label">{label}</span>
          {description && <span className="pt-list-row-desc">{description}</span>}
        </span>
      </div>
      {(control ?? children) != null && <div className="pt-list-row-control">{control ?? children}</div>}
    </div>
  );
}
