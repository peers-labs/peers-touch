import { CronToolbarSurface, type CronToolbarSurfaceProps } from '@peers-touch/ui-composite/cron-toolbar';

export function CronToolbarPrototype({ labels, query, onQueryChange, onCreate }: CronToolbarSurfaceProps) {
  return <CronToolbarSurface labels={labels} query={query} onQueryChange={onQueryChange} onCreate={onCreate} />;
}
