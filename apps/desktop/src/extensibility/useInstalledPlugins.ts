import { useCallback, useEffect, useRef, useState } from 'react';

import { extensibilityApi, type InstalledRecord } from './api';

export interface InstalledPluginsState {
  records: InstalledRecord[];
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

/** Load native install records (records.json SoT) through the Tauri command. */
export function useInstalledPlugins(): InstalledPluginsState {
  const [records, setRecords] = useState<InstalledRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  // Only the very first load should swap the whole surface to skeletons.
  // Background refreshes after install/uninstall must keep the current list
  // mounted so the grid does not flash or jump ("安装完界面晃动").
  const hasLoadedRef = useRef(false);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    if (!hasLoadedRef.current) setLoading(true);
    extensibilityApi
      .listInstalled()
      .then((next) => {
        if (!cancelled) {
          setRecords(next);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (cancelled) return;
        hasLoadedRef.current = true;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  return { records, loading, error, refresh };
}
