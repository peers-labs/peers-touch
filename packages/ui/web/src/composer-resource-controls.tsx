import { useRef, type KeyboardEvent } from 'react';
import { Button, IconButton } from './actions';
import { Alert } from './feedback';
import { Icon } from './icon';
import { Popover, Tooltip } from './overlays';
import { TextField } from './fields';
import './composer-resource-controls.css';

export type ComposerResourceView = 'root' | 'files' | 'history';
export interface ComposerResourceItem {
  id: string;
  label: string;
  detail?: string;
}
export interface ComposerResourceControlsProps {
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
  open, view, onOpenChange, onViewChange, onPickAttachment,
  files, fileQuery, fileState, fileError, onFileQueryChange, onPickFile,
  onMoreFiles, onContinueFiles, recent, onPickRecent, labels,
}: ComposerResourceControlsProps) {
  const menuRef = useRef<HTMLDivElement>(null);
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
  const pickAttachment = () => { onPickAttachment(); onOpenChange(false); };
  const back = () => {
    onViewChange('root');
    requestAnimationFrame(() => menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus());
  };
  const entries = view === 'files' ? files : recent;
  return (
    <div className="pt-composer-resources" data-pt-composer-resources>
        <Popover open={open} onOpenChange={onOpenChange} placement="top"
          density="compact" label={labels.add} content={
            <div className="pt-composer-resources__menu" data-view={view}
              data-pt-composer-add-menu={view}>
              {view === 'root' ? (
                <div ref={menuRef} className="pt-composer-resources__list" role="menu" onKeyDown={navigate}>
                  <Button actionId="composer.add.fileSearch" role="menuitem" emphasis="quiet"
                    density="compact" fullWidth contentAlign="start"
                    leading={<Icon iconId="search" size={16} />} label={labels.files}
                    data-pt-composer-add="file-search" onActivate={() => onViewChange('files')} />
                  <Button actionId="composer.add.attachment" role="menuitem" emphasis="quiet"
                    density="compact" fullWidth contentAlign="start"
                    leading={<Icon iconId="paperclip" size={16} />} label={labels.attachment}
                    data-pt-composer-add="attachment" onActivate={pickAttachment} />
                  <Button actionId="composer.add.recent" role="menuitem" emphasis="quiet"
                    density="compact" fullWidth contentAlign="start"
                    leading={<Icon iconId="history" size={16} />} label={labels.recent}
                    data-pt-composer-add="recent" onActivate={() => onViewChange('history')} />
                </div>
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
      <Tooltip label={labels.attachment} placement="top" open={open ? false : undefined}>
        <IconButton actionId="composer.attachment" iconId="paperclip" iconSize={16}
          label={labels.attachment} title="" emphasis="quiet" density="compact"
          data-pt-agent-composer-attachment-choose onActivate={pickAttachment} />
      </Tooltip>
    </div>
  );
}
