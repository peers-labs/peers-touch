import { useSyncExternalStore } from 'react';
import {
  globalExtensionRegistry,
  type ContributionDescriptor,
  type ExtensionPointId,
} from './registry';

interface UseContributionsOptions {
  includeDisabled?: boolean;
}

/**
 * Subscribe a React renderer to one extension point.
 *
 * Uses the Desktop React copy via useSyncExternalStore; the shared registry is
 * framework-agnostic. The server snapshot makes renderToStaticMarkup tests
 * reflect the current registry deterministically.
 */
export function useExtensionContributions(
  ep: ExtensionPointId,
  options: UseContributionsOptions = {},
): ContributionDescriptor[] {
  const snapshot = useSyncExternalStore(
    (onChange) => globalExtensionRegistry.subscribe(onChange),
    () => globalExtensionRegistry.getSnapshot(),
    () => globalExtensionRegistry.getSnapshot(),
  );

  return snapshot
    .filter((contribution) => contribution.ep === ep)
    .filter((contribution) => options.includeDisabled || contribution.enabled)
    .sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      if (a.pluginId !== b.pluginId) return a.pluginId < b.pluginId ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}
