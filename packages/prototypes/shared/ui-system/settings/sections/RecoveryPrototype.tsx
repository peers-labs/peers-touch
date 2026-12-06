import { useEffect, useRef, useState } from 'react';
import type { FeedbackChannel } from '@peers-touch/ui';
import { RecoverySurface, type RecoveryModel } from '@peers-touch/ui-composite/recovery';
import { usePrefs } from '../../prefs';

const demoWords = Array.from({ length: 24 }, (_, i) => `demo${i + 1}`);

/** Deterministic failure/retry fixtures, never a real mnemonic or backend. */
export function RecoveryPrototype({ feedback }: { feedback: FeedbackChannel }) {
  const { locale } = usePrefs();
  const scenario = new URLSearchParams(location.search).get('recoveryReview');
  const pendingProtection = scenario === 'keys' || scenario === 'refresh';
  const hasBackup = ['keys', 'status', 'ready', 'fresh', 'refresh', 'restore-failed'].includes(scenario ?? '');
  const [words, setWords] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [restored, setRestored] = useState(false);
  const revision = useRef(1);
  const restoreAttempts = useRef(0);
  const timers = useRef(new Set<number>());
  const schedule = (callback: () => void, delay: number) => {
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      callback();
    }, delay);
    timers.current.add(timer);
  };
  useEffect(() => () => {
    for (const timer of timers.current) window.clearTimeout(timer);
    timers.current.clear();
  }, []);
  const [model, setModel] = useState<RecoveryModel>({
    identityReady: scenario !== 'fresh', statusKnown: true,
    exists: hasBackup, latestTime: hasBackup ? 1796500000000 : undefined,
    latestRevision: hasBackup ? 'demo-revision-1' : undefined,
    protectionReady: scenario === 'ready' || scenario === 'restore-failed' ? true : null,
    pending: scenario === 'upload' ? { revisionId: 'demo-revision-1', recoveryEpoch: 1, receiptVerified: false }
      : pendingProtection ? { revisionId: 'demo-revision-1', recoveryEpoch: 1, receiptVerified: true,
        issue: { stage: 'prekeys', message: locale.startsWith('zh') ? '站点暂时无法发布恢复密钥。' : 'Station could not publish recovery keys.' } } : null,
    statusError: scenario === 'status' || scenario === 'refresh' ? 'Station is temporarily unavailable.' : null,
    operationError: null, loading: false, creating: false, restoring: false,
  });
  useEffect(() => {
    if (scenario !== 'refresh') return;
    // Accelerated unchanged reads expose transient frames without real account data.
    let finish: ReturnType<typeof setTimeout> | undefined;
    const timer = setInterval(() => {
      setModel(m => ({ ...m, loading: true }));
      finish = setTimeout(() => setModel(m => ({ ...m, loading: false })), 300);
    }, 1_000);
    return () => { clearInterval(timer); clearTimeout(finish); };
  }, [scenario]);
  const refresh = () => new Promise<void>(resolve => {
    setModel(m => ({ ...m, loading: true }));
    schedule(() => {
      setModel(m => ({ ...m, loading: false, statusError: null }));
      resolve();
    }, 1_000);
  });
  const backup = () => {
    setRestored(false);
    setModel(m => ({ ...m, creating: true, operationError: null }));
    schedule(() => {
      const nextRevision = `demo-revision-${++revision.current}`;
      setModel(m => ({
        ...m, creating: false, exists: true, latestTime: 1796500000000,
        latestRevision: m.pending?.revisionId ?? nextRevision,
        pending: null, protectionReady: true, statusError: null, operationError: null,
      }));
    }, 200);
  };
  const restore = () => {
    setModel(m => ({ ...m, restoring: true, operationError: null }));
    schedule(() => {
      if (scenario === 'restore-failed' && restoreAttempts.current++ === 0) {
        setModel(m => ({ ...m, restoring: false,
          operationError: { operation: 'restore', message: locale.startsWith('zh')
            ? '短语与这份备份不匹配，请核对已保存的单词后重试。'
            : 'The phrase does not match this backup. Check your saved words and retry.' } }));
        return;
      }
      setModel(m => ({ ...m, identityReady: true, restoring: false, operationError: null }));
      setWords(null);
      setSaved(false);
      setRestored(true);
    }, 200);
  };
  return <RecoverySurface model={model} locale={locale} feedback={feedback}
    words={words} phraseSaved={saved} generating={false} phraseError={null} restored={restored}
    onGenerate={() => { setWords(demoWords); setSaved(false); setRestored(false); }}
    onSavedChange={setSaved} onCopy={() => {}}
    onBackup={backup} onRefresh={refresh} onRestore={restore}
    onRestoreInputChange={() => {
      setRestored(false);
      setModel(m => m.operationError?.operation === 'restore' ? { ...m, operationError: null } : m);
    }} />;
}
