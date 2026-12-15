import { useRef, type HTMLAttributes } from 'react';
import { IconButton } from './actions';
import { TextField } from './fields';
import { Icon } from './icon';
import { Segmented } from './selection';
import { SubBar } from './advanced-layout';
import './moments.css';

export interface MomentScopeBarProps<T extends string> extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  query: string;
  onQueryChange: (query: string) => void;
  copy: { scope: string; search: string; action: string };
  actionId: string;
  actionClassName?: string;
  actionAcceptanceId?: string;
  onAction: () => void;
  disabled?: boolean;
}

/** One scope, one nearby search and one fixed action slot. */
export function MomentScopeBar<T extends string>({ value, options, onChange, query, onQueryChange,
  copy, actionId, actionClassName = '', actionAcceptanceId, onAction, disabled, className = '', ...rootProps }: MomentScopeBarProps<T>) {
  const input = useRef<HTMLInputElement>(null);
  return <SubBar {...rootProps} containerName="moment-scope"
    className={`sk-moments-subbar${className ? ` ${className}` : ''}`}
    leading={<Segmented<T> label={copy.scope} density="compact" options={[...options]} scrollable
      className="sk-scope-island" value={value} disabled={disabled} onValueChange={next => { if (next) onChange(next); }} />}
    trailing={<>
      <label className="sk-scope-wrap" onClick={event => {
        if (!(event.target as HTMLElement).closest('input,button,a')) input.current?.focus();
      }}>
        <TextField ref={input} className="sk-scope-search" aria-label={copy.search}
          data-scope-search={value} placeholder={copy.search} value={query} onValueChange={onQueryChange}
          clearable onClear={() => onQueryChange('')} leading={<Icon iconId="search" size={15} />}
          appearance="search" disabled={disabled} />
      </label>
      <IconButton actionId={actionId} iconId="plus" iconSize={18} label={copy.action}
        emphasis="secondary" density="normal" className={`sk-subbar-add ${actionClassName}`}
        data-acceptance-id={actionAcceptanceId} onActivate={onAction}
        availability={disabled ? { kind: 'disabled', reason: copy.action } : undefined} />
    </>} />;
}
