import { useEffect, useState } from 'react';
import { RecoverySurface, type RecoveryModel } from '@peers-touch/ui-composite/recovery';
import { usePrefs } from '../../prefs';

const demoWords = Array.from({ length: 24 }, (_, i) => `demo${i + 1}`);

/** Deterministic failure/retry fixtures, never a real mnemonic or backend. */
export function RecoveryPrototype() {
  const { locale } = usePrefs();
  const scenario = new URLSearchParams(location.search).get('recoveryReview');
  const pendingProtection = scenario === 'keys' || scenario === 'refresh';
  const [words, setWords] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [restored, setRestored] = useState(false);
  const [model, setModel] = useState<RecoveryModel>({
    identityReady: scenario !== 'fresh', statusKnown: true,
    exists: ['keys', 'status', 'ready', 'fresh', 'refresh'].includes(scenario ?? ''),
    latestTime: ['keys', 'status', 'ready', 'fresh', 'refresh'].includes(scenario ?? '') ? 1796500000000 : undefined,
    protectionReady: scenario === 'ready' ? true : null,
    pending: scenario === 'upload' ? { revisionId: 'demo-revision', recoveryEpoch: 1, receiptVerified: false }
      : pendingProtection ? { revisionId: 'demo-revision', recoveryEpoch: 1, receiptVerified: true,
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
    window.setTimeout(() => {
      setModel(m => ({ ...m, loading: false, statusError: null }));
      resolve();
    }, 1_000);
  });
  const backup = () => {
    setModel(m => ({ ...m, creating: true, operationError: null }));
    window.setTimeout(() => setModel(m => ({
      ...m, creating: false, exists: true, latestTime: 1796500000000,
      pending: null, protectionReady: true, statusError: null, operationError: null,
    })), 200);
  };
  return <RecoverySurface model={model} locale={locale}
    words={words} phraseSaved={saved} generating={false} phraseError={null} restored={restored}
    onGenerate={() => { setWords(demoWords); setSaved(false); }}
    onSavedChange={setSaved} onCopy={() => {}}
    onBackup={backup} onRefresh={refresh}
    onRestore={() => setRestored(true)} onRestoreInputChange={() => setRestored(false)} />;
}
