import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { IconId } from '@peers-touch/ui-assets';
import { Button, IconButton } from './actions';
import { Alert } from './feedback';
import { Icon } from './icon';
import { Dialog, Menu, Popover, Tooltip } from './overlays';
import { TextField } from './fields';
import './composer-resource-controls.css';

export type ComposerResourceView = 'root' | 'family' | 'files' | 'history';
export interface ComposerResourceItem {
  id: string;
  label: string;
  detail?: string;
}
export interface ComposerPluginAction extends ComposerResourceItem {
  iconId: IconId;
  selected?: boolean;
  unavailableReason?: string;
  onActivate: () => void;
}
export interface ComposerPluginFamily extends ComposerResourceItem {
  iconId: IconId;
  actions: readonly ComposerPluginAction[];
}
export interface ComposerResourceControlsProps {
  picker?: ReactNode;
  binding?: ReactNode;
  families?: readonly ComposerPluginFamily[];
  familyId?: string;
  onFamilyChange?: (id: string) => void;
  showAttachmentButton?: boolean;
  onFilesPicked?: (files: File[]) => void;
  open: boolean;
  view: ComposerResourceView;
  onOpenChange: (open: boolean) => void;
  onViewChange: (view: ComposerResourceView) => void;
  onPickAttachment: () => void;
  files: readonly ComposerResourceItem[];
  fileQuery: string;
  fileState: 'idle' | 'loading' | 'ready' | 'unavailable';
  fileError?: string | null;
  onFileQueryChange: (query: string) => void;
  onPickFile: (id: string) => void;
  onMoreFiles?: () => void;
  onContinueFiles?: () => void;
  recent: readonly ComposerResourceItem[];
  onPickRecent: (id: string) => void;
  labels: {
    add: string; attachment: string; files: string; recent: string; back: string;
    search: string; loading: string; unavailable: string; filesEmpty: string;
    recentEmpty: string; more: string; continue: string;
  };
}

/** One presentation for the composer's two resource controls and lazy picker.
 * Workspace access, upload drafts and topic selection remain with the host. */
export function ComposerResourceControls({
  families, familyId, onFamilyChange, showAttachmentButton = true, onFilesPicked,
  open, view, onOpenChange, onViewChange, onPickAttachment,
  files, fileQuery, fileState, fileError, onFileQueryChange, onPickFile,
  onMoreFiles, onContinueFiles, recent, onPickRecent, labels, picker, binding,
}: ComposerResourceControlsProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role=menuitem]'));
    if (!items.length) return;
    const current = items.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLButtonElement);
    let next: number;
    if (event.key === 'ArrowDown') next = (current + 1) % items.length;
    else if (event.key === 'ArrowUp') next = (current < 0 ? items.length - 1 : current - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    items[next].focus();
  };
  const pickAttachment = () => {
    if (onFilesPicked) fileInputRef.current?.click();
    else onPickAttachment();
    onOpenChange(false);
  };
  const back = () => {
    onViewChange('root');
    requestAnimationFrame(() => menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus());
  };
  const entries = view === 'files' ? files : recent;
  const family = families?.find(item => item.id === familyId);
  const rootRows: readonly ComposerPluginAction[] = families
    ? families.map(item => ({ ...item, onActivate: () => {
      onFamilyChange?.(item.id); onViewChange('family');
    } }))
    : [
      { id: 'file-search', label: labels.files, iconId: 'search', onActivate: () => onViewChange('files') },
      { id: 'attachment', label: labels.attachment, iconId: 'paperclip', onActivate: pickAttachment },
      { id: 'recent', label: labels.recent, iconId: 'history', onActivate: () => onViewChange('history') },
    ];
  const rows = view === 'family' ? family?.actions ?? [] : rootRows;
  return (
    <><div className="pt-composer-resources" data-pt-composer-resources>
      {onFilesPicked && <input ref={fileInputRef} type="file" multiple hidden
        onChange={event => {
          const files = Array.from(event.currentTarget.files ?? []);
          if (files.length) onFilesPicked(files);
          event.currentTarget.value = '';
        }} />}
        <Popover open={open} onOpenChange={onOpenChange} placement="top"
          density="compact" label={labels.add} content={
            <div className="pt-composer-resources__menu" data-view={view}
              data-pt-composer-add-menu={view}>
              {view === 'root' || view === 'family' ? (
                <>
                {view === 'family' && <div className="pt-composer-resources__head">
                  <IconButton actionId="composer.add.back" iconId="arrow-left" iconSize={16}
                    label={labels.back} title="" emphasis="quiet" density="compact"
                    data-pt-composer-add-back onActivate={back} />
                  <span>{family?.label}</span>
                </div>}
                <div ref={menuRef} className="pt-composer-resources__list" role="menu" onKeyDown={navigate}>
                  {rows.map(item => <Button key={item.id} actionId={`composer.add.${item.id}`}
                    role="menuitem" emphasis="quiet" density="compact" fullWidth contentAlign="start"
                    leading={<Icon iconId={item.iconId} size={16} />}
                    aria-label={item.label} aria-pressed={item.selected}
                    availability={item.unavailableReason ? { kind: 'disabled', reason: item.unavailableReason } : undefined}
                    data-pt-composer-add={item.id} onActivate={item.id === 'attachment' ? pickAttachment : item.onActivate}>
                    <span className="pt-composer-resources__label">{item.label}</span>
                    {item.detail && <span className="pt-composer-resources__detail">{item.detail}</span>}
                    {(view === 'root' && families) || item.selected
                      ? <Icon iconId={item.selected ? 'check' : 'chevron-right'} size={13} /> : null}
                  </Button>)}
                  {!rows.length && <p className="pt-composer-resources__empty">{labels.filesEmpty}</p>}
                </div>
                </>
              ) : (
                <>
                  <div className="pt-composer-resources__head">
                    <IconButton actionId="composer.add.back" iconId="arrow-left" iconSize={16}
                      label={labels.back} title="" emphasis="quiet" density="compact"
                      data-pt-composer-add-back onActivate={back} />
                    <span>{view === 'files' ? labels.files : labels.recent}</span>
                  </div>
                  {view === 'files' && (
                    <TextField autoFocus clearable value={fileQuery} aria-label={labels.search}
                      placeholder={labels.search} onClear={() => onFileQueryChange('')}
                      onValueChange={onFileQueryChange} />
                  )}
                  {view === 'files' && fileError && <Alert tone="danger" title={fileError} />}
                  {view === 'files' && fileState === 'loading' && (
                    <p className="pt-composer-resources__empty" role="status">{labels.loading}</p>
                  )}
                  {view === 'files' && fileState === 'unavailable' && !fileError && (
                    <p className="pt-composer-resources__empty" data-pt-composer-add-unavailable>{labels.unavailable}</p>
                  )}
                  {(view === 'history' || fileState === 'ready') && (
                    <div className="pt-composer-resources__list" role="menu" onKeyDown={navigate}>
                      {entries.map(item => (
                        <Button key={item.id} actionId={`composer.add.${view}.${item.id}`}
                          role="menuitem" emphasis="quiet" density="compact" fullWidth contentAlign="start"
                          leading={<Icon iconId={view === 'files' ? 'file' : 'clock'} size={16} />}
                          aria-label={item.label} title={[item.label, item.detail].filter(Boolean).join(' · ')}
                          data-pt-composer-add-file={view === 'files' ? item.id : undefined}
                          data-pt-composer-add-topic={view === 'history' ? item.id : undefined}
                          onActivate={() => view === 'files' ? onPickFile(item.id) : onPickRecent(item.id)}>
                          <span className="pt-composer-resources__label">{item.label}</span>
                          {item.detail && <span className="pt-composer-resources__detail">{item.detail}</span>}
                        </Button>
                      ))}
                      {!entries.length && (
                        <p className="pt-composer-resources__empty">{view === 'files' ? labels.filesEmpty : labels.recentEmpty}</p>
                      )}
                    </div>
                  )}
                  {view === 'files' && onMoreFiles && (
                    <Button actionId="composer.add.files.more" emphasis="quiet" density="compact"
                      label={labels.more} onActivate={onMoreFiles} />
                  )}
                  {view === 'files' && onContinueFiles && (
                    <Button actionId="composer.add.files.continue" emphasis="quiet" density="compact"
                      label={labels.continue} onActivate={onContinueFiles} />
                  )}
                </>
              )}
            </div>
          }>
          <Tooltip label={labels.add} placement="top" open={open ? false : undefined}>
            <IconButton actionId="composer.add.toggle" iconId="plus" iconSize={16}
              label={labels.add} title="" emphasis="quiet" density="compact" data-pt-composer-add-toggle />
          </Tooltip>
        </Popover>
      {showAttachmentButton && <Tooltip label={labels.attachment} placement="top" open={open ? false : undefined}>
        <IconButton actionId="composer.attachment" iconId="paperclip" iconSize={16}
          label={labels.attachment} title="" emphasis="quiet" density="compact"
          data-pt-agent-composer-attachment-choose onActivate={pickAttachment} />
      </Tooltip>}
    </div>{picker}{binding}</>
  );
}

export interface ComposerPickerItem extends ComposerResourceItem {
  kind: 'directory' | 'file' | 'connector';
  selected: boolean;
}
export interface ComposerResourcePickerProps {
  open: boolean;
  onClose: () => void;
  roots: readonly ComposerResourceItem[];
  rootId: string;
  onRootChange: (id: string) => void;
  breadcrumbs: readonly ComposerResourceItem[];
  onNavigate: (id: string) => void;
  items: readonly ComposerPickerItem[];
  query: string;
  onQueryChange: (value: string) => void;
  onBrowse: (id: string) => void;
  onToggle: (id: string) => void;
  onUseDirectory?: () => void;
  onAddRoot?: (path: string) => void;
  selectedCount: number;
  targetControl?: ReactNode;
  onConfirm: () => void;
  labels: { title: string; roots: string; search: string; empty: string; browse: string;
    select: string; addRoot: string; rootPath: string; currentDirectory: string; confirm: string; cancel: string;
    selectedCount: (count: number) => string };
}

/** Resource browsing is independent of an execution-space selector. */
export function ComposerResourcePicker(props: ComposerResourcePickerProps) {
  const { labels } = props;
  const [newRoot, setNewRoot] = useState<string | null>(null);
  return <Dialog open={props.open} width={620} title={labels.title} closeLabel={labels.cancel}
    onDismiss={props.onClose} footer={
      <div className="pt-composer-picker__footer">
        <span className="pt-composer-resources__detail" aria-live="polite">{props.selectedCount ? labels.selectedCount(props.selectedCount) : ''}</span>
        <Button actionId="resource.cancel" density="compact" emphasis="quiet" label={labels.cancel} onActivate={props.onClose} />
        <Button actionId="resource.confirm" density="compact" emphasis="primary" label={labels.confirm}
          data-pt-resource-confirm availability={props.selectedCount ? undefined : { kind: 'disabled', reason: labels.select }}
          onActivate={props.onConfirm} />
      </div>
    }>
    {props.targetControl && <div className="pt-composer-picker__target">{props.targetControl}</div>}
    <div className="pt-composer-picker" data-pt-resource-picker data-single-source={!props.roots.length || undefined}>
      {!!props.roots.length && <aside className="pt-composer-picker__roots" aria-label={labels.roots}>
        <span className="pt-composer-picker__caption">{labels.roots}</span>
        <div className="pt-composer-resources__list">
          {props.roots.map(root => <Button key={root.id} actionId={`resource.root.${root.id}`}
            emphasis="quiet" density="compact" fullWidth contentAlign="start"
            leading={<Icon iconId="folder" size={15} />} aria-pressed={root.id === props.rootId}
            data-pt-resource-root={root.id} title={root.detail} onActivate={() => props.onRootChange(root.id)}>
            <span className="pt-composer-resources__label">{root.label}</span>
          </Button>)}
        </div>
        {props.onAddRoot && <Button actionId="resource.add-root" emphasis="quiet" density="compact"
          fullWidth contentAlign="start" leading={<Icon iconId="plus" size={14} />}
          label={labels.addRoot} data-pt-resource-add-root onActivate={() => setNewRoot('')} />}
        {newRoot !== null && <div className="pt-composer-picker__new-root">
          <TextField autoFocus value={newRoot} aria-label={labels.rootPath} placeholder={labels.rootPath}
            onValueChange={setNewRoot} />
          <Button actionId="resource.add-root.confirm" emphasis="quiet" density="compact" label={labels.addRoot}
            availability={newRoot.trim() ? undefined : { kind: 'disabled', reason: labels.rootPath }}
            onActivate={() => { props.onAddRoot?.(newRoot.trim()); setNewRoot(null); }} />
        </div>}
      </aside>}
      <div className="pt-composer-picker__content">
        <TextField autoFocus clearable value={props.query} aria-label={labels.search}
          placeholder={labels.search} onClear={() => props.onQueryChange('')} onValueChange={props.onQueryChange} />
        {!!props.breadcrumbs.length && <nav className="pt-composer-picker__breadcrumbs" aria-label={labels.browse}>
          {props.breadcrumbs.map(item => <Button key={item.id} actionId={`resource.path.${item.id}`}
            emphasis="quiet" density="compact" label={item.label} onActivate={() => props.onNavigate(item.id)} />)}
        </nav>}
        <div className="pt-composer-picker__entries">
          {props.items.map(item => <div className="pt-composer-picker__entry" key={item.id}>
            <Button actionId={`resource.browse.${item.id}`} emphasis="quiet" density="compact"
              fullWidth contentAlign="start" leading={<Icon iconId={item.kind === 'directory' ? 'folder'
                : item.kind === 'connector' ? 'link' : 'file'} size={16} />}
              data-pt-resource-item={item.id} onActivate={() => item.kind === 'directory' ? props.onBrowse(item.id) : props.onToggle(item.id)}>
              <span className="pt-composer-resources__label">{item.label}</span>
              {item.kind === 'directory' && <Icon iconId="chevron-right" size={13} />}
            </Button>
            <Tooltip label={item.selected ? labels.cancel : labels.select} placement="top">
              <IconButton actionId={`resource.select.${item.id}`} iconId={item.selected ? 'check' : 'plus'}
                iconSize={14} label={`${labels.select} ${item.label}`} title="" emphasis="quiet" density="compact"
                aria-pressed={item.selected} data-pt-resource-select={item.id} onActivate={() => props.onToggle(item.id)} />
            </Tooltip>
          </div>)}
          {!props.items.length && <p className="pt-composer-resources__empty">{labels.empty}</p>}
        </div>
        {props.onUseDirectory && <Button actionId="resource.use-directory" emphasis="quiet" density="compact"
          contentAlign="start" leading={<Icon iconId="folder" size={15} />} label={labels.currentDirectory}
          data-pt-resource-use-directory onActivate={props.onUseDirectory} />}
      </div>
    </div>
  </Dialog>;
}

export function ComposerResourceStrip({ items, onRemove, targetControl, removeLabel }: {
  items: readonly (ComposerResourceItem & { iconId: IconId })[];
  onRemove: (id: string) => void;
  targetControl: ReactNode;
  removeLabel: string;
}) {
  return <div className="pt-composer-resource-strip" data-pt-resource-strip>
    {targetControl}
    {items.map(item => <div className="pt-composer-resource-chip" key={item.id} data-pt-resource-chip={item.id}>
      <Tooltip label={item.detail ?? item.label} placement="top">
        <span className="pt-composer-resource-chip__name"><Icon iconId={item.iconId} size={14} />
          <span className="pt-composer-resources__label">{item.label}</span></span>
      </Tooltip>
      <IconButton actionId={`resource.remove.${item.id}`} iconId="close" iconSize={12} density="compact"
        label={`${removeLabel} ${item.label}`} title="" emphasis="quiet" onActivate={() => onRemove(item.id)} />
    </div>)}
  </div>;
}

/**
 * Controlled execution-space menu: the single chooser for a working directory,
 * worktree, task directory or sandbox. The composer binds it through
 * {@link ComposerExecutionSpace}; other flows (e.g. creating a task) embed it
 * directly so directory/sandbox selection never forks into a bespoke control.
 */
export interface ExecutionSpaceSelectProps {
  value: string;
  choices: readonly ComposerResourceItem[];
  onChange: (id: string) => void;
  /** Accessible name / fallback trigger label. */
  label: string;
  /** Render each choice's detail (path or sandbox capability) under its name. */
  showDetail?: boolean;
  fullWidth?: boolean;
  /** Composer footer opens upward; a centered dialog field opens downward. */
  placement?: 'top' | 'bottom';
  className?: string;
}

export function ExecutionSpaceSelect({ value, choices, onChange, label, showDetail = false, fullWidth = false, placement = 'bottom', className }: ExecutionSpaceSelectProps) {
  const selected = choices.find(item => item.id === value) ?? choices[0];
  return (
    <Menu className={className} label={label} placement={placement} actions={choices.map(choice => ({
      id: `execution.space.${choice.id}`,
      label: showDetail && choice.detail ? (
        <span className="pt-execution-space-option">
          <span className="pt-execution-space-option__label">{choice.label}</span>
          <span className="pt-execution-space-option__detail">{choice.detail}</span>
        </span>
      ) : choice.label,
      leading: <Icon iconId={choice.id === value ? 'check' : 'folder'} size={14} />,
      onActivate: () => onChange(choice.id),
    }))}>
      <Button actionId="execution.space.choose" emphasis="quiet" density="compact" fullWidth={fullWidth}
        contentAlign="start" leading={<Icon iconId="folder" size={14} />}
        label={selected?.label ?? label}
        trailing={<Icon iconId="chevron-down" size={12} />} />
    </Menu>
  );
}

export function ComposerExecutionSpace({ space, choices, onConfirm, labels }: {
  space?: ComposerResourceItem;
  choices: readonly ComposerResourceItem[];
  onConfirm: (id: string) => void;
  labels: { title: string; choose: string; hint: string; fixed: string; confirm: string };
}) {
  const [selectedId, setSelectedId] = useState(choices[0]?.id ?? '');
  return <div className="pt-composer-space" data-pt-execution-space={space?.id ?? 'unbound'}>
    {space ? <Tooltip label={`${labels.fixed} ${space.detail ?? ''}`} placement="top">
      <span className="pt-composer-space__fixed"><Icon iconId="lock" size={13} />
        <span>{labels.title}</span><span className="pt-composer-resources__label">{space.label}</span></span>
    </Tooltip> : <>
      <ExecutionSpaceSelect value={selectedId} choices={choices} onChange={setSelectedId} label={labels.choose} placement="top" />
      <Tooltip label={labels.hint} placement="top">
        <Button actionId="execution.space.confirm" emphasis="secondary" density="compact"
          label={labels.confirm} onActivate={() => onConfirm(selectedId)} />
      </Tooltip>
    </>}
  </div>;
}
