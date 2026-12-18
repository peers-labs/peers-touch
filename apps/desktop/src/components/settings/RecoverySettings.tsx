import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { recoveryCopy } from '@peers-touch/ui-composite/recovery';
import { RecoveryPresentation } from './RecoveryPresentation';
import { messagingRecoveryService } from '../../services/messaging-recovery-service';
import { currentRecoveryScopeGuard, useMessagingRecoveryStore } from '../../store/messagingRecovery';
import { useSessionStore } from '../../store/session';
import { feedbackChannel, notifySuccess } from '../../ui/feedback';

export function RecoverySettings() {
  const actorPtid = useSessionStore(s => s.authenticated ? s.currentUser?.actorPtid : null);
  const sessionEpoch = useSessionStore(s => s.sessionEpoch);
  const scopeVersion = useMessagingRecoveryStore(s => s.scopeVersion);
  return actorPtid
    ? <AuthenticatedRecoverySettings key={`${actorPtid}:${sessionEpoch}:${scopeVersion}`} />
    : null;
}

/** Scoped command adapter. Presentation and admission hints live in the shared surface. */
function AuthenticatedRecoverySettings() {
  const { i18n } = useTranslation();
  const c = recoveryCopy(i18n.language);
  const recovery = useMessagingRecoveryStore();
  const [words, setWords] = useState<string[] | null>(null);
  const [phraseSaved, setPhraseSaved] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [phraseError, setPhraseError] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const generatingRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const guard = () => {
    const scopeCurrent = currentRecoveryScopeGuard();
    return () => mounted.current && scopeCurrent();
  };

  async function generate() {
    const state = useMessagingRecoveryStore.getState();
    // A pending Station revision only blocks another Station upload; it must
    // not block generating a phrase for an independent local file export.
    if (generatingRef.current || words || (state.loading && !state.statusKnown) || state.creating || state.restoring
      || !state.identity?.ready) return;
    const isCurrent = guard();
    generatingRef.current = true;
    setGenerating(true);
    setPhraseError(null);
    try {
      const result = await messagingRecoveryService.generatePhrase();
      if (!isCurrent()) return;
      if (result.wordCount !== 24 || result.words.length !== 24) throw new Error(c.generateFailed);
      setWords(result.words);
      setPhraseSaved(false);
    } catch {
      if (isCurrent()) setPhraseError(c.generateFailed);
    } finally {
      if (isCurrent()) { generatingRef.current = false; setGenerating(false); }
    }
  }

  async function backup() {
    const state = useMessagingRecoveryStore.getState();
    if (generatingRef.current || (state.loading && !state.statusKnown) || state.creating || state.restoring || !state.identity?.ready
      || !state.statusKnown || (!state.pending && (!phraseSaved || words?.length !== 24))) return;
    const isCurrent = guard();
    setPhraseError(null);
    setRestored(false);
    try {
      const result = state.pending ? await state.retryRevision(state.pending.revisionId)
        : await state.createRevision(words!.join(' '));
      if (isCurrent() && result.recoveryPoolReady) notifySuccess(c.backupDone);
    } catch { /* The scoped store owns the exact operation failure. */ }
  }

  async function restore(phrase: string) {
    const state = useMessagingRecoveryStore.getState();
    if (generatingRef.current || (state.loading && !state.statusKnown) || state.creating || state.restoring || state.pending
      || !state.exists || phrase.split(/\s+/).length !== 24) return;
    const isCurrent = guard();
    try {
      await state.restoreLatest(phrase);
      if (isCurrent()) { setWords(null); setPhraseSaved(false); setRestored(true); }
    } catch { /* Keep the entered phrase in the dialog; store owns the reason. */ }
  }

  async function copy() {
    if (!words) return;
    const isCurrent = guard();
    setPhraseError(null);
    try {
      await navigator.clipboard.writeText(words.join(' '));
      if (isCurrent()) notifySuccess(c.copied);
    } catch {
      if (isCurrent()) setPhraseError(c.copyFailed);
    }
  }

  async function exportFile() {
    const state = useMessagingRecoveryStore.getState();
    if (generatingRef.current || state.exporting || state.creating || state.restoring
      || !state.identity?.ready || words?.length !== 24 || !phraseSaved) return;
    const isCurrent = guard();
    setPhraseError(null);
    try {
      const result = await state.exportFile(words!.join(' '));
      if (!isCurrent()) return;
      if (!result.cancelled) notifySuccess(c.exportDone);
    } catch { /* The scoped store owns the exact operation failure. */ }
  }

  return <RecoveryPresentation locale={i18n.language} feedback={feedbackChannel} model={{
    identityReady: recovery.identity?.ready === true, statusKnown: recovery.statusKnown,
    exists: recovery.exists, latestTime: recovery.latest?.createdAtUnixMs,
    latestRevision: recovery.latest?.revision,
    protectionReady: recovery.protectionReady, pending: recovery.pending,
    statusError: recovery.statusError, operationError: recovery.operationError,
    loading: recovery.loading, creating: recovery.creating, restoring: recovery.restoring,
    exporting: recovery.exporting, local: recovery.localRecovery,
  }} words={words} phraseSaved={phraseSaved} generating={generating} phraseError={phraseError}
    restored={restored} onGenerate={() => void generate()} onSavedChange={setPhraseSaved}
    onCopy={() => void copy()} onBackup={() => void backup()}
    onExportFile={() => void exportFile()}
    onRefresh={() => recovery.refresh().catch(() => {})}
    onRestore={phrase => void restore(phrase)}
    onRestoreInputChange={() => { recovery.clearRestoreError(); setRestored(false); }} />;
}
