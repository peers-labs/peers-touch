export interface PendingBrowserCreation {
  sessionId: string;
  retired: boolean;
  completed: Promise<void>;
  cleanupError?: unknown;
  finish: (cleanupError?: unknown) => void;
}

export function browserSessionCleanupError(failures: unknown[], message: string) {
  return Object.assign(new Error(message), {
    code: 'BROWSER_SESSION_CLEANUP_FAILED',
    failures,
  });
}

/**
 * Local resource lifetime of the existing browser-session store.
 * Station still owns registration and leases; these fences only prevent a
 * retired local operation from publishing or retaining its worker.
 */
export function createBrowserSessionLifetime() {
  const epochs = new Map<string, number>();
  const pending = new Map<string, Set<PendingBrowserCreation>>();
  const epoch = (conversationId: string) => epochs.get(conversationId) ?? 0;

  return {
    epoch,
    isCurrent: (conversationId: string, version: number) => epoch(conversationId) === version,
    begin(conversationId: string, sessionId: string): PendingBrowserCreation {
      let complete!: () => void;
      const completed = new Promise<void>(resolve => { complete = resolve; });
      const creations = pending.get(conversationId) ?? new Set<PendingBrowserCreation>();
      const operation: PendingBrowserCreation = {
        sessionId,
        retired: false,
        completed,
        finish(cleanupError) {
          operation.cleanupError = cleanupError;
          creations.delete(operation);
          if (creations.size === 0) pending.delete(conversationId);
          complete();
        },
      };
      creations.add(operation);
      pending.set(conversationId, creations);
      return operation;
    },
    retire(conversationId: string): PendingBrowserCreation[] {
      epochs.set(conversationId, epoch(conversationId) + 1);
      const creations = [...(pending.get(conversationId) ?? [])];
      for (const operation of creations) operation.retired = true;
      return creations;
    },
  };
}
