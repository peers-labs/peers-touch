import { useState } from 'react';
import { Button, Collapsible, Dialog, Field, FilePickButton, Flex, Segmented, Text, TextField } from '@peers-touch/ui';
import { useT, type StringKey } from '../../prefs';
import { draftId } from '../../agent/conversation/composer-state';
import { fileCategory, formatFileBytes, type PreviewFile } from './file-preview';
import { SELF_FILE_CONTEXT, fileContextLabel, type FileContextRef } from './file-context';

function localExpiry(value: string | null | undefined) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Mounted on intent; upload and PATCH preserve distinct expiry semantics. */
export function FileDetailsDialog({ file, onDismiss, onSave }: {
  file: PreviewFile | null; onDismiss: () => void; onSave: (file: PreviewFile) => void;
}) {
  const { t } = useT();
  const [picked, setPicked] = useState<File | null>(null);
  const [name, setName] = useState(file?.name ?? '');
  const contexts: FileContextRef[] = file?.contexts ?? [SELF_FILE_CONTEXT];
  const [expiryMode, setExpiryMode] = useState('leave');
  const [initialExpiry] = useState(() => localExpiry(file?.expiresAt));
  const [expiry, setExpiry] = useState(initialExpiry);
  const reason = !file && !picked ? t('files.needFile')
    : !name.trim() ? t('files.nameAria')
    : expiryMode === 'set' && (!expiry || !Number.isFinite(new Date(expiry).getTime())) ? t('files.expiryRequired') : '';
  return <Dialog open width={520} title={t(file ? 'files.editTitle' : 'files.dialogTitle')}
    closeLabel={t('common.close')} onDismiss={onDismiss} footer={<>
      <Button actionId="files.form-cancel" emphasis="quiet" label={t('common.cancel')} onActivate={onDismiss} />
      <Button actionId="files.form-save" emphasis="primary" label={t(file ? 'common.save' : 'files.submit')}
        availability={reason ? { kind: 'disabled', reason } : undefined} onActivate={() => {
          if (reason) return;
          onSave({
            id: file?.id ?? `file-${draftId()}`, name: name.trim(),
            mime: file?.mime ?? (picked?.type || 'application/octet-stream'), contexts,
            bytes: file?.bytes ?? picked?.size ?? 0, updatedAt: new Date().toISOString(),
            deleted: false,
            expiresAt: expiryMode === 'clear' ? null : expiryMode === 'set'
              ? expiry === initialExpiry && file?.expiresAt ? file.expiresAt : new Date(expiry).toISOString()
              : file?.expiresAt ?? null,
          });
        }} />
    </>}>
    <Flex gap={12}>
      <Text tone="secondary">{t('fileBrowser.preview')}</Text>
      {!file && <Flex direction="row" align="center" gap={8} wrap="wrap">
        <FilePickButton actionId="files.pick" label={t('files.browse')} onFiles={files => {
          const next = files[0]; if (next) { setPicked(next); setName(next.name); }
        }} />
        <Text>{picked ? `${picked.name} · ${formatFileBytes(picked.size)}` : t('files.needFile')}</Text>
      </Flex>}
      <Field label={t('files.nameAria')}><TextField aria-label={t('files.nameAria')} value={name} onValueChange={setName} /></Field>
      <Field label={t('fileBrowser.category')}><Text>{t(`fileBrowser.category.${fileCategory({ name, mime: file?.mime ?? picked?.type ?? '' })}`)}</Text></Field>
      <Field label={t('fileBrowser.context')} description={!file ? t('fileBrowser.uploadContext') : undefined}>
        <Flex gap={4}>{contexts.map(item => <Text key={`${item.kind}:${item.id}`}>{fileContextLabel(item, t)}</Text>)}</Flex>
      </Field>
      {file && <Collapsible title={t('fileBrowser.moreSettings')}>
      <Field label={t('files.expiry')}>
        <Segmented label={t('files.expiry')} value={expiryMode} density="compact"
          options={['leave', 'set', 'clear'].map(value => ({ value, label: t(`files.expiry${value === 'leave' ? 'Leave' : value === 'set' ? 'Set' : 'Clear'}` as StringKey) }))}
          onValueChange={value => setExpiryMode(value ?? 'leave')} />
      </Field>
      {expiryMode === 'leave' && <Text tone="secondary">{file.expiresAt ?? t('files.neverExpires')}</Text>}
      {expiryMode === 'set' && <Field label={t('files.expiry')}><TextField type="datetime-local" aria-label={t('files.expiry')}
        value={expiry} onValueChange={setExpiry} /></Field>}
      </Collapsible>}
      {reason && <Text tone="secondary" role="status">{reason}</Text>}
    </Flex>
  </Dialog>;
}
