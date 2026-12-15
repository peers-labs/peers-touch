import { useCallback, useEffect, useState } from 'react';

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

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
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
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  return { records, loading, error, refresh };
}
