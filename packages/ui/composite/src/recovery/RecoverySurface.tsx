import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Dialog, Icon, ListRow, ListSection, Tag, TextArea } from '@peers-touch/ui';
import { recoveryCopy, recoveryMessage } from './recovery.copy';
import type { RecoverySurfaceProps } from './recovery.types';
import './recovery.css';

/** Both hosts consume this complete surface; only data and commands differ. */
export function RecoverySurface({
  model, locale, words, phraseSaved, generating, phraseError, restored,
  onGenerate, onSavedChange, onCopy, onBackup, onRefresh, onRestore, onRestoreInputChange,
}: RecoverySurfaceProps) {
  const c = recoveryCopy(locale);
  const [visible, setVisible] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const checkingStatusRef = useRef(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreInput, setRestoreInput] = useState('');
  useEffect(() => {
    if (restored) { setRestoreInput(''); setRestoreOpen(false); }
  }, [restored]);
  const busy = generating || (model.loading && !model.statusKnown) || model.creating || model.restoring;
  const refreshStatus = async () => {
    if (checkingStatusRef.current) return;
    checkingStatusRef.current = true;
    setCheckingStatus(true);
    try { await onRefresh(); }
    catch { /* The model owns status-read feedback. */ }
    finally { checkingStatusRef.current = false; setCheckingStatus(false); }
  };
  const pending = model.pending;
  const issue = model.operationError?.operation === 'backup'
    ? model.operationError : pending?.issue;
  const stage = issue?.stage ?? (pending ? pending.receiptVerified ? 'prekeys' : 'receipt' : undefined);
  const backupReason = busy ? c.busy : !model.identityReady ? c.noIdentity
    : !model.statusKnown ? c.unknown : !pending && !words ? c.generateFirst
      : !pending && !phraseSaved ? c.saveFirst : undefined;
  const restoreReason = busy ? c.busy : pending ? c.restoreBlocked
    : !model.exists ? c.noRestore : undefined;
  const restoreError = model.operationError?.operation === 'restore' ? model.operationError : null;
  const wordCount = restoreInput.trim().split(/\s+/).filter(Boolean).length;
  const closeRestore = () => {
    if (model.restoring) return;
    setRestoreInput('');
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

  return (
    <div className="ptc-recovery" data-recovery-surface>
      <div className="ptc-recovery-heading">
        <div><h2>{c.title}</h2><p>{c.subtitle}</p></div>
        <Button actionId="recovery-restore-open" data-recovery-restore-open density="compact"
          emphasis="quiet" label={c.restoreOpen} title={restoreReason}
          availability={restoreReason ? { kind: 'disabled', reason: restoreReason } : undefined}
          onActivate={() => { setRestoreOpen(true); onRestoreInputChange(); }} />
      </div>
      <ListSection inset>
        <ListRow label={c.backupStatus} description={time ?? (!model.exists ? c.noBackup : undefined)}
          control={<Tag data-recovery-upload tone={pending && !pending.receiptVerified ? 'warning'
            : model.exists ? 'success' : 'neutral'}>{uploadState}</Tag>} />
        <ListRow label={c.protectionStatus} description={c.protectionDesc}
          control={<Tag data-recovery-protection tone={!pending && model.protectionReady === true
            ? 'success' : pending || model.protectionReady === false ? 'warning' : 'neutral'}>{protectionState}</Tag>} />
        {model.statusError && <div className="ptc-recovery-notice" data-recovery-status-error>
          <Alert variant="inline" tone="warning" title={c.statusFailed} description={recoveryMessage(model.statusError, locale)}
            action={<Button actionId="recovery-status-retry" label={c.refresh} density="compact"
              execution={checkingStatus ? 'pending' : 'idle'}
              availability={busy ? { kind: 'disabled', reason: c.busy } : undefined}
              onActivate={() => void refreshStatus()} />} />
        </div>}
        {!model.identityReady && model.statusKnown && <ListRow label={c.noIdentity} />}
        {(pending || issue) && (!issue || issue.message !== model.statusError)
          && <div className="ptc-recovery-notice" data-recovery-backup-issue>
          <Alert variant="inline" tone={issue ? 'danger' : 'info'}
            title={stage ? c.stages[stage] : c.backupFailed}
            description={issue ? recoveryMessage(issue.message, locale)
              : pending?.receiptVerified ? c.pendingKeys : c.pendingUpload} />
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
              {words.map((word, i) => <li key={i}><span>{i + 1}.</span>{word}</li>)}
            </ol> : <div className="ptc-recovery-hidden">{c.hidden}</div>}
            <Checkbox data-recovery-saved checked={phraseSaved} disabled={busy || !!pending}
              label={c.saved} onCheckedChange={onSavedChange} />
            <p data-recovery-saved-hint>{phraseSaved ? c.savedDone : c.savedHint}</p>
          </div> : <Button actionId="recovery-generate" data-recovery-generate
            label={generating ? c.generating : c.generate}
            execution={generating ? 'pending' : 'idle'}
            availability={busy ? { kind: 'disabled', reason: c.busy } : undefined}
            onActivate={onGenerate} />} />}
        {phraseError && <div className="ptc-recovery-notice"><Alert variant="inline" tone="danger" title={phraseError} /></div>}
        {restored && <ListRow data-recovery-restored label={c.restored} description={c.restoredDesc} />}
        <div className="ptc-recovery-footer">
          <Button actionId="recovery-backup-create" data-recovery-backup-create emphasis="primary"
            label={model.creating ? c.creating : pending ? pending.receiptVerified ? c.retryKeys : c.retryUpload
              : model.operationError?.operation === 'backup' ? c.retryCreate : c.create}
            execution={model.creating ? 'pending' : 'idle'}
            title={backupReason}
            availability={backupReason ? { kind: 'disabled', reason: backupReason } : undefined}
            onActivate={onBackup} />
          {pending && issue && <p>{pending.receiptVerified ? c.pendingKeys : c.pendingUpload}</p>}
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
          <Alert variant="inline" tone="info" title={c.restoreInfo} />
          {restoreError && <Alert variant="inline" tone="danger" title={c.restoreFailed}
            description={recoveryMessage(restoreError.message, locale)} />}
        </div>
      </Dialog>
    </div>
  );
}
