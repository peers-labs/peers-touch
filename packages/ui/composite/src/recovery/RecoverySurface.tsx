import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Dialog, Icon, ListRow, ListSection, Tag, TextArea, type FeedbackChannel } from '@peers-touch/ui';
import { recoveryCopy, recoveryMessage } from './recovery.copy';
import type { RecoverySurfaceProps } from './recovery.types';
import './recovery.css';

/** The containing window owns the channel and its single FeedbackHost. */
function useRecoveryFailure(
  feedback: FeedbackChannel, id: string, occurrence: string | null,
  message: string, dismissLabel: string,
) {
  useEffect(() => () => feedback.resolveNotice(id), [feedback, id]);
  useEffect(() => {
    if (!occurrence) { feedback.resolveNotice(id); return; }
    feedback.notify({
      id, dedupeKey: occurrence, message, dismissLabel,
      category: 'process', tone: 'danger', duration: 0,
    });
  }, [feedback, id, occurrence, message, dismissLabel]);
}

/** Both hosts consume this complete surface; only data and commands differ. */
export function RecoverySurface({
  model, locale, words, phraseSaved, generating, phraseError, restored, feedback,
  onGenerate, onSavedChange, onCopy, onBackup, onExportFile, onRefresh, onRestore, onRestoreInputChange,
}: RecoverySurfaceProps) {
  const c = recoveryCopy(locale);
  const [visible, setVisible] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const checkingStatusRef = useRef(false);
  const mounted = useRef(true);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreInput, setRestoreInput] = useState('');
  const [forgotOpen, setForgotOpen] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (restored) { setRestoreInput(''); setForgotOpen(false); setRestoreOpen(false); }
  }, [restored]);
  const busy = generating || (model.loading && !model.statusKnown) || model.creating || model.restoring;
  const refreshStatus = async () => {
    if (checkingStatusRef.current) return;
    checkingStatusRef.current = true;
    setCheckingStatus(true);
    try { await onRefresh(); }
    catch { /* The scoped model retains the status-read failure. */ }
    finally {
      checkingStatusRef.current = false;
      if (mounted.current) setCheckingStatus(false);
    }
  };
  const pending = model.pending;
  const backupProblem = model.operationError?.operation === 'backup'
    ? model.operationError : null;
  const issue = backupProblem ?? pending?.issue;
  const stage = issue?.stage ?? (pending ? pending.receiptVerified ? 'prekeys' : 'receipt' : undefined);
  const progressStage = pending?.issue?.stage ?? (pending?.receiptVerified ? 'prekeys' : 'receipt');
  const backupReason = busy ? c.busy : !model.identityReady ? c.noIdentity
    : !model.statusKnown ? c.unknown : !pending && !words ? c.generateFirst
      : !pending && !phraseSaved ? c.saveFirst : undefined;
  const restoreReason = busy ? c.busy : pending ? c.restoreBlocked
    : !model.exists ? c.noRestore : undefined;
  const restoreError = model.operationError?.operation === 'restore' ? model.operationError : null;
  const statusFailure = model.statusError && model.statusError !== issue?.message
    ? model.statusError : null;
  const backupOccurrence = issue
    ? `${backupProblem?.revisionId ?? pending?.revisionId ?? ''}:${issue.stage ?? ''}:${issue.message}`
    : null;
  useRecoveryFailure(feedback, 'recovery.status.failure', statusFailure,
    statusFailure ? `${c.statusFailed} ${recoveryMessage(statusFailure, locale)}` : '', c.dismissNotice);
  useRecoveryFailure(feedback, 'recovery.backup.failure', backupOccurrence,
    issue ? `${c.backupFailed}${stage ? ` · ${c.stages[stage]}` : ''} · ${recoveryMessage(issue.message, locale)}` : '',
    c.dismissNotice);
  useRecoveryFailure(feedback, 'recovery.phrase.failure', phraseError, phraseError ?? '', c.dismissNotice);
  useRecoveryFailure(feedback, 'recovery.restore.failure', restoreError?.message ?? null,
    restoreError ? `${c.restoreFailed} · ${recoveryMessage(restoreError.message, locale)}` : '', c.dismissNotice);
  const wordCount = restoreInput.trim().split(/\s+/).filter(Boolean).length;
  const closeRestore = () => {
    if (model.restoring) return;
    setRestoreInput('');
    setForgotOpen(false);
    setRestoreOpen(false);
    onRestoreInputChange();
  };
  const uploadState = pending && !pending.receiptVerified ? c.awaitingUpload
    : model.exists ? c.uploaded : model.statusKnown ? c.none : c.unknown;
  const protectionState = pending ? c.pending : model.protectionReady === true ? c.ready
    : model.protectionReady === false ? c.pending : c.unknown;
  const time = model.latestTime ? new Date(model.latestTime).toLocaleString(locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }) : undefined;
  const statusRetryVisible = !!model.statusError || checkingStatus;
  const formatTime = (value?: number | null) => value
    ? new Date(value).toLocaleString(locale, {
      year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    })
    : undefined;
  const local = model.local ?? null;
  const phraseGenerated = local?.phraseGenerated ?? !!words;
  const fileSaved = local?.backupFileSaved ?? false;
  const exportReason = busy || model.exporting ? c.busy
    : !model.identityReady ? c.noIdentity
      : !words ? c.generateFirst
        : !phraseSaved ? c.saveFirst : undefined;

  return (
    <div className="ptc-recovery" data-recovery-surface>
      <div className="ptc-recovery-heading">
        <div><h2>{c.title}</h2><p>{c.subtitle}</p></div>
        <Button actionId="recovery-restore-open" data-recovery-restore-open density="compact"
          emphasis="secondary" leading={<Icon iconId="archive-restore" size={15} />}
          label={c.restoreOpen} title={restoreReason}
          availability={restoreReason ? { kind: 'disabled', reason: restoreReason } : undefined}
          onActivate={() => { setForgotOpen(false); setRestoreOpen(true); onRestoreInputChange(); }} />
      </div>
      <ListSection inset>
        <ListRow label={c.backupStatus} description={time ?? (!model.exists ? c.noBackup : undefined)}
          control={<div className="ptc-recovery-status-control">
            <Tag data-recovery-upload data-recovery-revision={model.latestRevision}
              tone={pending && !pending.receiptVerified ? 'warning'
              : model.exists ? 'success' : 'neutral'}>{uploadState}</Tag>
            <span className="ptc-recovery-status-retry" data-visible={statusRetryVisible}
              aria-hidden={!statusRetryVisible} inert={!statusRetryVisible}>
              <Button actionId="recovery-status-retry" data-recovery-status-retry
                label={c.refresh} density="compact" emphasis="quiet"
                execution={checkingStatus ? 'pending' : 'idle'}
                availability={busy || !statusRetryVisible
                  ? { kind: 'disabled', reason: c.busy } : undefined}
                onActivate={() => void refreshStatus()} />
            </span>
          </div>} />
        <ListRow label={c.protectionStatus} description={c.protectionDesc}
          control={<Tag data-recovery-protection tone={!pending && model.protectionReady === true
            ? 'success' : pending || model.protectionReady === false ? 'warning' : 'neutral'}>{protectionState}</Tag>} />
        {local && <>
          <ListRow label={c.localPhraseLabel}
            description={phraseGenerated ? formatTime(local.phraseGeneratedAt) : undefined}
            control={<Tag data-recovery-local-phrase
              tone={phraseGenerated ? 'success' : 'neutral'}>
              {phraseGenerated ? c.generatedState : c.notGenerated}
            </Tag>} />
          <ListRow label={c.localFileLabel} description={c.exportDesc}
            control={<Tag data-recovery-local-file
              tone={fileSaved ? 'success' : 'neutral'}>
              {fileSaved ? c.savedState : c.notSaved}
            </Tag>} />
        </>}
        {!model.identityReady && model.statusKnown && <ListRow label={c.noIdentity} />}
        {pending && <div className="ptc-recovery-notice" data-recovery-backup-progress>
          <Alert variant="inline" tone="info"
            title={c.stages[progressStage]}
            description={pending.receiptVerified ? c.pendingKeys : c.pendingUpload} />
        </div>}
        {model.identityReady && (!pending || words) && <ListRow layout="stacked" label={c.phrase}
          description={c.phraseDesc} control={words ? <div className="ptc-recovery-phrase">
            <div className="ptc-recovery-phrase-actions">
              <Button actionId="recovery-reveal" density="compact" emphasis="quiet"
                label={visible ? c.hide : c.reveal} aria-pressed={visible}
                leading={<Icon iconId={visible ? 'eye-off' : 'eye'} size={14} />}
                onActivate={() => setVisible(!visible)} />
              <Button actionId="recovery-copy-phrase" density="compact" emphasis="quiet"
                label={c.copy} leading={<Icon iconId="copy" size={14} />} onActivate={onCopy} />
            </div>
            {visible ? <ol className="ptc-recovery-words" data-recovery-phrase>
              {words.map((word, i) => <li key={i}>
                <span className="ptc-recovery-word-index">{i + 1}.</span>
                <span data-recovery-word>{word}</span>
              </li>)}
            </ol> : <div className="ptc-recovery-hidden">{c.hidden}</div>}
            <Checkbox data-recovery-saved checked={phraseSaved} disabled={busy}
              label={c.saved} onCheckedChange={onSavedChange} />
            <p data-recovery-saved-hint>{phraseSaved ? c.savedDone : c.savedHint}</p>
          </div> : <Button actionId="recovery-generate" data-recovery-generate
            label={generating ? c.generating : c.generate}
            execution={generating ? 'pending' : 'idle'}
            availability={busy ? { kind: 'disabled', reason: c.busy } : undefined}
            onActivate={onGenerate} />} />}
        {restored && <ListRow data-recovery-restored label={c.restored} description={c.restoredDesc} />}
        <div className="ptc-recovery-footer">
          {onExportFile && <Button actionId="recovery-export-file" data-recovery-export-file
            label={model.exporting ? c.exporting : c.exportFile}
            execution={model.exporting ? 'pending' : 'idle'}
            title={exportReason}
            availability={exportReason ? { kind: 'disabled', reason: exportReason } : undefined}
            onActivate={onExportFile} />}
          <Button actionId="recovery-backup-create" data-recovery-backup-create emphasis="primary"
            label={model.creating ? c.creating : pending ? pending.receiptVerified ? c.retryKeys : c.retryUpload
              : model.operationError?.operation === 'backup' ? c.retryCreate : c.create}
            execution={model.creating ? 'pending' : 'idle'}
            title={backupReason}
            availability={backupReason ? { kind: 'disabled', reason: backupReason } : undefined}
            onActivate={onBackup} />
          {restoreReason === c.restoreBlocked && <p data-recovery-restore-blocked>{restoreReason}</p>}
        </div>
      </ListSection>
      <Dialog open={restoreOpen && !restored} onDismiss={closeRestore}
        title={c.restoreTitle} width={560} closeLabel={c.cancel}
        footer={<>
          <Button actionId="recovery-restore-cancel" label={c.cancel} onActivate={closeRestore}
            availability={model.restoring ? { kind: 'disabled', reason: c.busy } : undefined} />
          <Button actionId="recovery-restore-submit" data-recovery-restore-submit emphasis="primary"
            label={c.restore} execution={model.restoring ? 'pending' : 'idle'}
            availability={model.restoring || wordCount !== 24 || !!restoreReason
              ? { kind: 'disabled', reason: restoreReason ?? c.need24 } : undefined}
            onActivate={() => onRestore(restoreInput.trim().split(/\s+/).join(' '))} />
        </>}>
        <div className="ptc-recovery-restore">
          <p>{c.restoreDesc}</p>
          <TextArea aria-label={c.restoreInput} data-recovery-restore-input rows={4}
            value={restoreInput} disabled={model.restoring} placeholder={c.restorePlaceholder}
            onValueChange={value => { setRestoreInput(value); onRestoreInputChange(); }} />
          <span>{wordCount}/24</span>
          <Button actionId="recovery-forgot-phrase" data-recovery-forgot-phrase density="compact"
            emphasis="quiet" leading={<Icon iconId="key-round" size={14} />}
            aria-expanded={forgotOpen} label={c.forgotPhrase}
            onActivate={() => setForgotOpen(open => !open)} />
          {forgotOpen && (
            <Alert variant="inline" tone="warning" title={c.forgotPhrase} description={c.forgotPhraseHelp} />
          )}
          <Alert variant="inline" tone="info" title={c.restoreInfo} />
        </div>
      </Dialog>
    </div>
  );
}
