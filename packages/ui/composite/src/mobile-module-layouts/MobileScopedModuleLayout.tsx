import { useLayoutEffect, useRef, type ReactNode, type Ref } from 'react';
import { Button, Icon, IconButton, Segmented, SubBar, TextField, type SegmentedProps } from '@peers-touch/ui';
import './mobile-scoped-module-layout.css';

interface ModuleSearch {
  open: boolean;
  query: string;
  label: string;
  placeholder: string;
  openActionId: string;
  cancelActionId: string;
  cancelLabel: string;
  triggerFocusId?: string;
  fieldFocusId?: string;
  inputRef?: Ref<HTMLInputElement>;
  onOpen: () => void;
  onQueryChange: (query: string) => void;
  onClose: () => void;
}

export interface MobileScopedModuleLayoutProps<T extends string> {
  title?: string;
  scope: {
    label: string;
    value: T;
    options: SegmentedProps<T>['options'];
    onChange: (value: T) => void;
  };
  search: ModuleSearch;
  actions: ReactNode;
  children: ReactNode;
}

/** Fixed scope and search controls above the module's own scrolling content. */
export function MobileScopedModuleLayout<T extends string>({
  title, scope, search, actions, children,
}: MobileScopedModuleLayoutProps<T>) {
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const returnToTrigger = useRef(false);
  useLayoutEffect(() => {
    if (search.open || !returnToTrigger.current) return;
    returnToTrigger.current = false;
    searchTrigger.current?.focus({ preventScroll: true });
  }, [search.open]);

  const closeSearch = () => {
    returnToTrigger.current = true;
    search.onClose();
  };

  return (
    <div className="ptc-mobile-scoped-module" data-mobile-scoped-module
      onKeyDown={event => {
        if (!search.open || event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        closeSearch();
      }}>
      <header className="ptc-mobile-scoped-module-header" data-module-header
        data-primary-search={search.open ? 'active' : 'idle'}>
        {title && <h1 className="ptc-mobile-scoped-module-title">{title}</h1>}
        <SubBar className="ptc-mobile-scoped-module-bar"
          leading={search.open
            ? <div className="ptc-mobile-scoped-module-search" data-module-search>
                <TextField ref={search.inputRef} appearance="search" framing="navigation" reveal density="comfortable"
                  leading={<Icon iconId="search" size={18} />}
                  aria-label={search.label} placeholder={search.placeholder} data-focus-id={search.fieldFocusId}
                  value={search.query} onValueChange={search.onQueryChange} />
              </div>
            : <Segmented<T> label={scope.label} density="compact" appearance="navigation"
                value={scope.value} options={scope.options}
                onValueChange={value => { if (value !== undefined) scope.onChange(value); }} />}
          trailing={search.open
            ? <Button actionId={search.cancelActionId} emphasis="quiet" density="comfortable"
                label={search.cancelLabel} onActivate={closeSearch} />
            : <>
                <IconButton ref={searchTrigger} actionId={search.openActionId} iconId="search" iconSize={17}
                  label={search.label} data-focus-id={search.triggerFocusId} emphasis="quiet" density="comfortable"
                  onActivate={search.onOpen} />
                {actions}
              </>}
        />
      </header>
      <div className="ptc-mobile-scoped-module-body" data-module-body>{children}</div>
    </div>
  );
}
