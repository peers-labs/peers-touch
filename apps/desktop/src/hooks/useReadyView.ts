import { useEffect, useState, type ComponentType } from 'react';
import { coverLoading, failLoading } from '../kernel/loadingSurface';
import type { AppLifecycle } from '../types/navigation';

type ReadyComponent = ComponentType<{ lifecycle: AppLifecycle }>;
let loading: Promise<ReadyComponent> | undefined;

function loadReadyView(): Promise<ReadyComponent> {
  return loading ??= import('../views/ReadyView').then(module => module.ReadyView).catch(error => {
    loading = undefined;
    throw error;
  });
}

/** Load shell code at the authenticated boot edge, without owning its lifetime. */
export function useReadyView(enabled: boolean): ReadyComponent | null {
  const [View, setView] = useState<ReadyComponent | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!enabled || View) return;
    let active = true;
    coverLoading();
    const fail = (error: unknown) => {
      if (!active) return;
      active = false;
      clearTimeout(deadline);
      failLoading(error, () => setRetry(value => value + 1));
    };
    const deadline = setTimeout(() => {
      fail(new Error('Main window code did not load. Retry to open the window.'));
    }, 30_000);

    void loadReadyView().then(ReadyView => {
      if (!active) return;
      clearTimeout(deadline);
      setView(() => ReadyView);
    }, fail);

    return () => {
      active = false;
      clearTimeout(deadline);
    };
  }, [enabled, View, retry]);

  return View;
}
