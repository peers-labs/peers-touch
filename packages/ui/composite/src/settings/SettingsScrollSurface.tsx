import type { ReactNode, Ref } from 'react';
import './settings-scroll.css';

export interface SettingsScrollSurfaceProps {
  readonly children: ReactNode;
  readonly ref?: Ref<HTMLDivElement>;
  readonly tabIndex?: number;
  readonly 'data-settings-content'?: boolean;
  readonly 'data-search-settings-target'?: string;
}

/** One document scroll owner; section content contributes its natural height. */
export function SettingsScrollSurface({
  children, ref, tabIndex,
  'data-settings-content': settingsContent,
  'data-search-settings-target': searchTarget,
}: SettingsScrollSurfaceProps) {
  return (
    <div className="ptc-settings-scroll sc-settings__scroll sk-settings-scroll"
      ref={ref} tabIndex={tabIndex} data-settings-content={settingsContent}
      data-search-settings-target={searchTarget}>
      {children}
    </div>
  );
}
