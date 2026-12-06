import { useEffect, useRef, useState } from 'react';
import { Flex, Icon, IconButton, Tag, Text, TextField } from '@peers-touch/ui';
import './cron-toolbar.css';

export interface CronToolbarSurfaceProps {
  labels: {
    title: string;
    active: string;
    paused?: string;
    search: string;
    searchPlaceholder: string;
    closeSearch: string;
    newJob: string;
  };
  query: string;
  onQueryChange: (query: string) => void;
  onCreate: () => void;
}

/** Cron's identity and local tools share one stable row; the host owns jobs. */
export function CronToolbarSurface({ labels, query, onQueryChange, onCreate }: CronToolbarSurfaceProps) {
  const [expanded, setExpanded] = useState(false);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (!expanded && restoreFocus.current) {
      restoreFocus.current = false;
      searchTrigger.current?.focus();
    }
  }, [expanded]);

  const closeSearch = () => {
    onQueryChange('');
    restoreFocus.current = true;
    setExpanded(false);
  };

  return (
    <Flex direction="row" align="center" gap={12} className="ptc-cron-toolbar"
      onKeyDown={event => {
        if (!expanded || event.key !== 'Escape' || event.nativeEvent.isComposing
          || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        event.stopPropagation();
        closeSearch();
      }}>
      <Flex direction="row" align="center" gap={8} className="ptc-cron-toolbar__identity">
        <Text strong>{labels.title}</Text>
        <Tag tone="info">{labels.active}</Tag>
        {labels.paused && <Tag>{labels.paused}</Tag>}
      </Flex>
      <Flex direction="row" align="center" gap={8} className="ptc-cron-toolbar__actions">
        {expanded ? (
          <TextField appearance="search" density="normal" reveal autoFocus
            frameClassName="ptc-cron-toolbar__search"
            aria-label={labels.search} placeholder={labels.searchPlaceholder}
            value={query} onValueChange={onQueryChange}
            leading={<Icon iconId="search" size={16} />}
            trailing={(
              <IconButton actionId="cron-search-close" iconId="close" iconSize={16}
                density="compact" emphasis="quiet" label={labels.closeSearch}
                onActivate={closeSearch} />
            )}
          />
        ) : (
          <IconButton ref={searchTrigger} actionId="cron-search-open"
            iconId="search" iconSize={16} density="normal" emphasis="quiet"
            label={labels.search} aria-expanded={false}
            onActivate={() => setExpanded(true)} />
        )}
        <IconButton actionId="cron-new" iconId="plus" iconSize={16}
          density="normal" emphasis="quiet" label={labels.newJob} onActivate={onCreate} />
      </Flex>
    </Flex>
  );
}
