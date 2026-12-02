import { useRef, useState } from 'react';
import { Button } from './actions';
import { Alert } from './feedback';
import { Dialog } from './overlays';

export function MomentShareDialog({ postId, copy, onShare, onClose, errorLabel }: {
  postId: string;
  copy: { title: string; description: string; cancel: string; share: string; pending: string };
  onShare: (operationId: string) => Promise<void>;
  onClose: () => void;
  errorLabel: (error: unknown) => string;
}) {
  const attempt = useRef<string | null>(null);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function share() {
    if (inFlight.current) return;
    inFlight.current = true;
    attempt.current ??= crypto.randomUUID();
    setPending(true);
    setError('');
    try {
      await onShare(attempt.current);
      onClose();
    } catch (cause) {
      setError(errorLabel(cause));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  const dismiss = () => { if (!inFlight.current) onClose(); };
  return <Dialog open title={copy.title} description={copy.description} closeLabel={copy.cancel}
    onDismiss={dismiss} footer={<>
      <Button actionId={`moment.share.cancel.${postId}`} label={copy.cancel} emphasis="quiet"
        availability={pending ? { kind: 'disabled', reason: copy.pending } : undefined} onActivate={dismiss} />
      <Button actionId={`moment.share.confirm.${postId}`} label={copy.share} emphasis="primary"
        execution={pending ? 'pending' : 'idle'} data-acceptance-id="social-share-confirm"
        onActivate={() => void share()} />
    </>}>
    {error && <Alert variant="inline" tone="danger" description={error} />}
  </Dialog>;
}

export function MomentOriginalLink({ postId, reference, label, unavailable, resolve, onOpen }: {
  postId: string;
  reference: string;
  label: string;
  unavailable: string;
  resolve: (reference: string) => Promise<string>;
  onOpen: (postId: string, reference: string) => void;
}) {
  const control = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function openOriginal() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setFailed(false);
    try {
      const id = await resolve(reference);
      // The user may have left this route (or hidden its Activity) while reading.
      if (control.current?.getClientRects().length) onOpen(id, reference);
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  return <>
    <Button ref={control} actionId={`moment.open-original.${postId}`} emphasis="quiet" density="compact"
      label={label} execution={pending ? 'pending' : 'idle'} data-acceptance-id="social-open-original"
      onActivate={() => void openOriginal()} />
    {failed && <Alert variant="inline" tone="warning" description={unavailable} />}
  </>;
}
