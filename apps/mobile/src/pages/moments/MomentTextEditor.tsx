import { useRef, useState } from 'react';
import { Alert, Button, Dialog, TextArea } from '@peers-touch/ui';

import { useMobileI18n } from '../../app/mobileI18n';
import type { SocialIntentPort } from '../../features/social/socialIntents';

export function MomentTextEditor({ postId, text, onSave, onClose }: {
  readonly postId: string;
  readonly text: string;
  readonly onSave: SocialIntentPort['updatePublicMomentText'];
  readonly onClose: () => void;
}) {
  const { t } = useMobileI18n();
  const [draft, setDraft] = useState(text);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const attempt = useRef<{ text: string; id: string } | null>(null);
  const submitting = useRef(false);
  const canSave = Boolean(draft.trim() && draft !== text);

  async function save() {
    if (!canSave || submitting.current) return;
    submitting.current = true;
    if (attempt.current?.text !== draft) {
      attempt.current = { text: draft, id: crypto.randomUUID() };
    }
    setPending(true);
    setFailure('');
    try {
      const result = await onSave(postId, draft, attempt.current.id);
      if (result.ok) onClose();
      else setFailure(result.error.message);
    } catch {
      setFailure('moments.publicFeed.retry');
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  const close = () => { if (!submitting.current) onClose(); };
  return (
    <Dialog open title={t('moments.edit.title')} description={t('moments.edit.description')}
      onDismiss={close} closeLabel={t('common.action.cancel')}
      footer={<>
        <Button actionId={`moment.edit.cancel.${postId}`} label={t('common.action.cancel')} emphasis="quiet" onActivate={close}
          availability={pending ? { kind: 'disabled', reason: t('moments.reaction.pending') } : undefined} />
        <Button actionId={`moment.edit.save.${postId}`} label={t('moments.edit.save')} emphasis="primary" execution={pending ? 'pending' : 'idle'}
          availability={canSave ? undefined : { kind: 'disabled', reason: t('moments.edit.changeRequired') }}
          onActivate={() => void save()} data-acceptance-id="social-edit-save" />
      </>}>
      <TextArea value={draft} onValueChange={setDraft} readOnly={pending}
        minimumRows={5} maximumRows={10} autoFocus
        aria-label={t('moments.edit.title')} data-acceptance-id="social-edit-input" />
      {failure && <Alert tone="danger" title={t(failure)} data-acceptance-id="social-edit-error" />}
    </Dialog>
  );
}
