import { useCallback } from 'react';
import { Button, Dialog } from '@peers-touch/ui';
import { Copy, Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { MessageArtifact } from '../../store/chat';
import { LazyMarkdown } from '../LazyMarkdown';
import { downloadArtifact } from './shared';
import { notifyError, notifySuccess } from '../../ui/feedback';
import { log } from '../../utils/logger';

interface MessageArtifactPreviewDialogProps {
  artifact: MessageArtifact | null;
  onClose: () => void;
}

const MARKDOWN_LANGUAGES = new Set(['markdown', 'md', 'mdx']);

/**
 * Read-only preview for a fence-parsed message artifact (e.g. a poem or
 * document the agent emitted in a ```text fence). The content already lives in
 * the message projection, so this viewer needs no Station artifact fetch.
 * Server-backed TurnArtifacts use the separate ArtifactDetailView portal.
 */
export function MessageArtifactPreviewDialog({
  artifact,
  onClose,
}: MessageArtifactPreviewDialogProps) {
  const { t } = useTranslation('chat');

  const handleCopy = useCallback(async () => {
    if (!artifact) return;
    try {
      await navigator.clipboard.writeText(artifact.content);
      notifySuccess(t('chat.message.toast.artifactCopied'));
    } catch (error) {
      log.warn('artifactPreview', 'Failed to copy message artifact', { error: String(error) });
      notifyError(t('chat.social.identity.details.copyFailed', {
        label: t('chat.message.artifact.title'),
      }));
    }
  }, [artifact, t]);

  const handleExport = useCallback(() => {
    if (!artifact) return;
    downloadArtifact(artifact);
    notifySuccess(t('chat.message.toast.artifactExported'));
  }, [artifact, t]);

  const isMarkdown = Boolean(artifact && MARKDOWN_LANGUAGES.has((artifact.language ?? '').toLowerCase()));
  const kindLabel = artifact
    ? t(`chat.message.artifact.kind.${artifact.kind}`)
    : '';

  return (
    <Dialog
      open={Boolean(artifact)}
      onDismiss={onClose}
      title={t('chat.message.artifact.previewTitle')}
      description={artifact ? `${kindLabel} · ${artifact.language || t('chat.message.code.plainText')}` : undefined}
      closeLabel={t('chat.message.artifact.previewClose')}
      width={760}
      className="sc-artifact-preview-dialog"
      contentStyle={{ maxHeight: 'min(62vh, 640px)', overflow: 'auto' }}
      footer={artifact ? (
        <div className="sc-artifact-preview__footer">
          <Button
            actionId="artifact-preview-copy"
            emphasis="secondary"
            density="compact"
            leading={<Copy size={14} />}
            label={t('chat.message.artifact.copy')}
            onActivate={handleCopy}
          />
          <Button
            actionId="artifact-preview-export"
            emphasis="secondary"
            density="compact"
            leading={<Download size={14} />}
            label={t('chat.message.artifact.export')}
            onActivate={handleExport}
          />
          <Button
            actionId="artifact-preview-close"
            emphasis="primary"
            density="compact"
            label={t('chat.message.artifact.previewClose')}
            onActivate={onClose}
          />
        </div>
      ) : undefined}
    >
      {artifact ? (
        isMarkdown ? (
          <div className="sc-artifact-preview__markdown">
            <LazyMarkdown content={artifact.content} />
          </div>
        ) : (
          <pre
            className={`sc-artifact-preview__raw${artifact.kind === 'document' ? ' is-document' : ' is-code'}`}
            data-pt-artifact-preview={artifact.id}
          >
            {artifact.content}
          </pre>
        )
      ) : null}
    </Dialog>
  );
}
