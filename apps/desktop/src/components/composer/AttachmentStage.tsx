import { AlertCircle, FileText, Image, Loader2, Music, Video } from 'lucide-react';
import { Flex, IconButton, Progress, Tooltip } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';

import type { AgentAttachmentDraft } from './useAgentAttachmentDrafts';

interface AttachmentStageProps {
  drafts: AgentAttachmentDraft[];
  onRemove: (id: string) => void;
  onRetry?: (id: string) => void;
}

const SOURCE_LABELS: Record<Exclude<NonNullable<AgentAttachmentDraft['source']>['side'], 'AGENT_ATTACHMENT_SOURCE_SIDE_UNSPECIFIED'>, string> = {
  AGENT_ATTACHMENT_SOURCE_SIDE_WORKTREE: 'chat.input.sourceWorktree',
  AGENT_ATTACHMENT_SOURCE_SIDE_BASE: 'chat.input.sourceBase',
  AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE: 'chat.input.sourceBefore',
  AGENT_ATTACHMENT_SOURCE_SIDE_AFTER: 'chat.input.sourceAfter',
};

/** Returns the appropriate icon component for a given MIME type. */
function iconForMime(mimeType: string) {
  if (mimeType.startsWith('image/')) return Image;
  if (mimeType.startsWith('video/')) return Video;
  if (mimeType.startsWith('audio/')) return Music;
  return FileText;
}

/** Formats byte size to human-readable string. */
function formatSize(size: number): string {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  if (size >= 1024) return `${Math.round(size / 1024)} KB`;
  return `${size} B`;
}

/**
 * Renders staged file attachment previews above the textarea.
 * Each draft shows a type icon, filename, size, progress (if uploading),
 * status indicator, and a remove button.
 */
export function AttachmentStage({ drafts, onRemove, onRetry }: AttachmentStageProps) {
  const { t } = useTranslation(['chat', 'agent']);

  if (drafts.length === 0) return null;

  return (
    <Flex direction="row" gap={8} wrap="wrap">
      {drafts.map((draft) => {
        const Icon = iconForMime(draft.mimeType);
        const isUploadFailed = draft.status === 'failed';
        const isRejected = draft.status === 'rejected';
        const isFailed = isUploadFailed || isRejected;
        const isUploading = draft.status === 'uploading';
        const attachmentId = draft.attachment?.attachment_id ?? draft.id;

        return (
          <Flex
            key={draft.id}
            direction="row"
            align="center"
            gap={6}
            data-pt-agent-composer-attachment={attachmentId}
            data-pt-agent-composer-attachment-object-ref={draft.attachment?.object_ref}
            data-pt-agent-composer-attachment-status={draft.status}
            style={{
              maxWidth: 260,
              padding: '5px 8px 5px 10px',
              borderRadius: 8,
              background: isFailed ? 'var(--pt-dangerSubtle)' : 'var(--pt-subtle)',
              border: isFailed ? '1px solid var(--pt-danger)' : '1px solid transparent',
              opacity: isUploading ? 0.85 : 1,
              position: 'relative',
              overflow: 'hidden',
            }}
          >
            {/* Type icon or preview thumbnail */}
            {draft.previewUrl ? (
              <img
                src={draft.previewUrl}
                alt={draft.name}
                style={{ width: 24, height: 24, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
              />
            ) : (
              <span style={{ color: isFailed ? 'var(--pt-danger)' : 'var(--pt-secondary)', flexShrink: 0 }}>
                {isFailed ? <AlertCircle size={16} /> : isUploading ? <Loader2 size={16} className="agent-upload-spin" /> : <Icon size={16} />}
              </span>
            )}

            {/* Name + size */}
            <Flex direction="column" style={{ minWidth: 0, flex: 1 }}>
              <span
                title={draft.source?.workspace_relative_path || draft.name}
                style={{
                  fontSize: 12,
                  color: isFailed ? 'var(--pt-danger)' : 'var(--pt-text)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {draft.source?.workspace_relative_path
                  ? `${draft.source.workspace_relative_path}${draft.source.start_line ? `:${draft.source.start_line}–${draft.source.end_line}` : ''}`
                  : draft.name}
              </span>
              {draft.source && draft.source.side !== 'AGENT_ATTACHMENT_SOURCE_SIDE_UNSPECIFIED' && (
                <span data-pt-agent-attachment-source-side={draft.source.side}>
                  {t(SOURCE_LABELS[draft.source.side])}
                </span>
              )}
              <span style={{ fontSize: 10, color: 'var(--pt-muted)' }}>
                {isUploading
                  ? t('chat.input.attachmentUploading')
                  : isRejected
                    ? t(
                        draft.error || 'agent.errors.attachmentRejected',
                        { ns: 'agent' },
                      )
                    : isUploadFailed
                    ? t('chat.input.attachmentUploadFailed')
                    : formatSize(draft.size)}
              </span>
            </Flex>

            {/* Retry button for failed uploads */}
            {isUploadFailed && onRetry && (
              <Tooltip label={t('chat.input.attachmentRetry')}>
                <IconButton
                  actionId="attachment.retry"
                  iconId="rotate-ccw"
                  label={t('chat.input.attachmentRetry')}
                  density="compact"
                  onActivate={() => onRetry(draft.id)}
                />
              </Tooltip>
            )}

            {/* Remove button */}
            <IconButton
              actionId={`attachment.remove.${attachmentId}`}
              iconId="close"
              density="compact"
              label={t('chat.input.attachmentRemove')}
              title={t('chat.input.attachmentRemove')}
              data-pt-agent-composer-attachment-remove={attachmentId}
              onActivate={() => onRemove(draft.id)}
            />

            {/* Upload progress bar */}
            {isUploading && (
              <Progress
                value={draft.progress}
                showValue={false}
                style={{
                  position: 'absolute',
                  bottom: 0,
                  left: 0,
                  right: 0,
                  margin: 0,
                }}
              />
            )}
          </Flex>
        );
      })}
      <style>
        {'.agent-upload-spin{animation:agent-upload-spin 1s linear infinite}@keyframes agent-upload-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}'}
      </style>
    </Flex>
  );
}
