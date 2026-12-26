import { Button, TextField, Icon, Menu, type MenuEntry } from '@peers-touch/ui';
import { useState, type ReactNode } from 'react';

import './composer-model-picker.css';

export interface ComposerModelChoice {
  id: string;
  modelId?: string;
  label: string;
  providerId: string;
  providerLabel: string;
  icon?: ReactNode;
}

/** Trigger labels stay within 25 characters so the model slot cannot crowd
 *  the composer input; the full selection is available via hover title. */
const TRIGGER_LABEL_MAX_CHARS = 25;

export function clampComposerModelLabel(label: string): string {
  const chars = Array.from(label);
  if (chars.length <= TRIGGER_LABEL_MAX_CHARS) return label;
  return `${chars.slice(0, TRIGGER_LABEL_MAX_CHARS).join('')}…`;
}

export interface ComposerModelPickerProps {
  choices: readonly ComposerModelChoice[];
  value: string;
  selected?: ComposerModelChoice;
  inherited: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  unavailableReason?: string;
  onSelect: (id: string) => void;
  labels: {
    select: string;
    search: string;
    empty: string;
    inherit: string;
    inheritedSelection: (model: string) => string;
  };
}

/** Both hosts supply their own catalog and selection; one surface owns the menu. */
export function ComposerModelPicker({ choices, value, selected, inherited, open: controlledOpen, onOpenChange, unavailableReason, onSelect, labels }: ComposerModelPickerProps) {
  const [query, setQuery] = useState('');
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  const current = selected ?? choices.find(choice => choice.id === value);
  const search = query.trim().toLocaleLowerCase();
  const matches = choices.filter(choice => `${choice.label} ${choice.providerLabel}`.toLocaleLowerCase().includes(search));
  const groups = new Map<string, ComposerModelChoice[]>();
  for (const choice of matches) {
    const group = groups.get(choice.providerId) ?? [];
    group.push(choice);
    groups.set(choice.providerId, group);
  }
  const mark = (selected: boolean) => <span className="pt-composer-model__mark" aria-hidden="true">
    {selected && <Icon iconId="check" size={14} />}
  </span>;
  const actions: MenuEntry[] = [{
    id: 'model.choice.inherit',
    label: <span className="pt-composer-model__choice" data-pt-agent-model-inherit>{labels.inherit}{mark(inherited)}</span>,
    onActivate: () => onSelect(''),
  }, ...Array.from(groups, ([providerId, group]) => ({
    id: `model.provider.${providerId}`,
    label: <span className="pt-composer-model__provider">{group[0].icon}<span>{group[0].providerLabel}</span></span>,
    children: group.map(choice => ({
      id: `model.choice.${choice.id}`,
      leading: choice.icon,
      label: <span className="pt-composer-model__choice"
        data-pt-agent-model-provider={choice.providerId} data-pt-agent-model-id={choice.modelId ?? choice.id}>
        <span className="pt-composer-model__name" title={choice.label}>{choice.label}</span>
        {mark(!inherited && value === choice.id)}
      </span>,
      onActivate: () => onSelect(choice.id),
    })),
  }))];
  const label = current?.label ?? labels.select;
  const fullLabel = inherited ? labels.inheritedSelection(label) : label;
  const triggerLabel = clampComposerModelLabel(fullLabel);
  return <Menu label={labels.select} placement="top" className="pt-composer-model-menu"
    open={open} onOpenChange={next => { setLocalOpen(next); onOpenChange?.(next); if (!next) setQuery(''); }}
    actions={actions} contentFrame={content => <div className="pt-composer-model__menu" data-pt-composer-model-menu>
      <TextField value={query} aria-label={labels.search} placeholder={labels.search}
        appearance="search" density="compact" autoFocus onValueChange={setQuery} />
      <div className="pt-composer-model__list">{content}</div>
      {!matches.length && <span className="pt-composer-model__empty" role="status">{labels.empty}</span>}
    </div>}>
    <Button actionId="composer.model" emphasis="quiet" density="compact" className="pt-composer-model-trigger"
      data-pt-agent-model-picker data-pt-agent-model-inherited={inherited}
      data-pt-agent-selected-provider={current?.providerId} data-pt-agent-selected-model={current?.modelId ?? value}
      title={unavailableReason ?? fullLabel}
      aria-label={fullLabel}
      leading={current?.icon} trailing={<Icon iconId={open ? 'chevron-up' : 'chevron-down'} size={12} />}>
      <span className="pt-composer-model__trigger-name" title={fullLabel}>{triggerLabel}</span>
    </Button>
  </Menu>;
}
