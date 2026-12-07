import { useEffect, useRef, useState } from 'react';
import { Flexbox } from 'react-layout-kit';
import { ActionIcon } from '@lobehub/ui';
import { Alert as PeersAlert, AudioPlayer, Image, CodeBlock, Tag } from '@peers-touch/ui';
import { CloudDownload, CloudUpload, ExternalLink, FolderOpen } from 'lucide-react';
import { Alert, Button, Dropdown, theme, Typography } from 'antd';
import { useTranslation } from 'react-i18next';

import type { ChatFileArtifact } from '../../../store/chatArtifacts';
import { useChatArtifactStore } from '../../../store/chatArtifacts';
import { useChatStore } from '../../../store/chat';
import { useTaskArtifactStore } from '../../../store/taskArtifacts';
import { useSessionStore } from '../../../store/session';
import type { LogicalArtifact } from '../../../gen/proto/domain/agent/agent_pb';
import { isArtifactDocument } from '../../../services/artifactDocument';
import { ArtifactDocumentReader } from '../../agent/ArtifactDocumentReader';
import { isArtifactMedia } from '../../../services/artifactMedia';
import { ToolArtifactRole } from '../../../gen/proto/domain/agent/agent_pb';
import { ToolSnapshotFeedback } from '../../agent/ToolSnapshotFeedback';

const EMPTY_ARTIFACTS: readonly LogicalArtifact[] = [];

interface ArtifactDetailViewProps {
  artifact: ChatFileArtifact;
}

export function ArtifactDetailView({ artifact }: ArtifactDetailViewProps) {
  const { token } = theme.useToken();
  const { t } = useTranslation('agent');
  const currentConversationId = useChatStore((state) => state.currentSessionKey);
  const epoch = useSessionStore((state) => state.sessionEpoch);
  const conversationId = artifact.conversationId;
  const isImage = artifact.kind === 'image';
  const isMedia = isArtifactMedia(artifact.mimeType);
  const preview = useChatArtifactStore((state) => state.previews[artifact.id]);
  const logicalArtifacts = useTaskArtifactStore((state) => state.artifactsByConversation[conversationId] ?? EMPTY_ARTIFACTS);
  const viewKey = `${epoch}:${currentConversationId}:${conversationId}:${artifact.id}`;
  const scopeRef = useRef({ key: viewKey, generation: 0 });
  if (scopeRef.current.key !== viewKey) {
    scopeRef.current = { key: viewKey, generation: scopeRef.current.generation + 1 };
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setBusy(false);
    setError(null);
    return () => { scopeRef.current.generation += 1; };
  }, [viewKey]);
  useEffect(() => {
    if ((isMedia || isArtifactDocument(artifact.name)) && currentConversationId === conversationId) {
      void useChatArtifactStore.getState().preview(artifact, currentConversationId).catch((cause) => {
        if (scopeRef.current.key === viewKey) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      });
    }
  }, [viewKey, isMedia]);
  const hasPatch = /(?:^|\n)@@ /.test(artifact.unifiedDiff);
  const diffState = artifact.diffTruncated ? 'truncated' : hasPatch ? 'complete' : 'missing';

  const run = async (action: () => Promise<void>) => {
    if (useChatStore.getState().currentSessionKey !== conversationId) {
      setError(t('agent.portal.artifact.originalDeviceHelp'));
      return;
    }
    const generation = scopeRef.current.generation;
    const current = () => generation === scopeRef.current.generation
      && epoch === useSessionStore.getState().sessionEpoch;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (current()) setBusy(false);
    }
  };

  const saveVersion = async (target?: LogicalArtifact) => {
    const generation = scopeRef.current.generation;
    const response = await useTaskArtifactStore.getState().claimFromFile({
      source: artifact,
      artifactId: target?.artifactId,
      expectedBaseVersionId: target?.currentVersionId,
    });
    if (generation !== scopeRef.current.generation
      || epoch !== useSessionStore.getState().sessionEpoch
      || !response.artifact || !response.version) return;
    await useTaskArtifactStore.getState().openPanel(
      conversationId, response.artifact.artifactId, response.version.versionId,
    );
  };

  return (
    <Flexbox gap={16} style={{ height: '100%' }}>
      <Flexbox horizontal align="center" justify="space-between">
        <Flexbox gap={2} style={{ minWidth: 0 }}>
          <Flexbox horizontal align="center" gap={8} style={{ minWidth: 0 }}>
            <Typography.Text strong ellipsis>{artifact.name}</Typography.Text>
            {artifact.changeType && (
              <Tag tone="neutral">{t(`agent.portal.artifact.change.${artifact.changeType}`)}</Tag>
            )}
          </Flexbox>
          <Typography.Text type="secondary" style={{ fontSize: 12 }} title={artifact.sha256}>
            {artifact.size.toLocaleString()} bytes · {artifact.sha256.slice(0, 12)}
          </Typography.Text>
        </Flexbox>
        <Flexbox horizontal gap={4}>
          {artifact.localAvailable && !isImage && !artifact.toolSource && (
            <>
              <ActionIcon
                aria-label={t('agent.portal.artifact.open')}
                data-pt-agent-artifact-action="open"
                disabled={busy}
                icon={ExternalLink}
                title={t('agent.portal.artifact.open')}
                onClick={() => void run(() => useChatArtifactStore.getState().openLocal(artifact))}
              />
              <ActionIcon
                aria-label={t('agent.portal.artifact.reveal')}
                disabled={busy}
                icon={FolderOpen}
                title={t('agent.portal.artifact.reveal')}
                onClick={() => void run(() => useChatArtifactStore.getState().openLocal(artifact, true))}
              />
              {!artifact.stationObjectRef && (
                <ActionIcon
                  aria-label={t('agent.portal.artifact.upload')}
                  data-pt-agent-artifact-action="upload"
                  disabled={busy}
                  icon={CloudUpload}
                  title={t('agent.portal.artifact.upload')}
                  onClick={() => void run(() => (
                    useChatArtifactStore.getState().upload(conversationId, artifact.id)
                  ))}
                />
              )}
            </>
          )}
          {(isImage || artifact.toolSource) && artifact.localAvailable && !artifact.stationObjectRef && (
            <ActionIcon
              aria-label={t('agent.portal.artifact.upload')} data-pt-agent-artifact-action="upload"
              disabled={busy} icon={CloudUpload} title={t('agent.portal.artifact.upload')}
              onClick={() => void run(() => useChatArtifactStore.getState().upload(currentConversationId, artifact.id))}
            />
          )}
          {(artifact.stationObjectRef || artifact.localAvailable) && (
            <ActionIcon
              aria-label={t('agent.portal.artifact.download')}
              data-pt-agent-artifact-action="download"
              disabled={busy}
              icon={CloudDownload}
              title={t('agent.portal.artifact.download')}
              onClick={() => void run(() => useChatArtifactStore.getState().download(artifact.id, currentConversationId))}
            />
          )}
        </Flexbox>
      </Flexbox>

      {error && <Alert type="error" showIcon message={error} />}
      {isMedia && currentConversationId === conversationId && (
        <Flexbox gap={8} data-pt-agent-artifact-preview-state={preview?.loading ? 'loading' : preview?.dataUrl ? 'ready' : 'unavailable'}>
          {preview?.dataUrl && (
            isImage ? <Image resource={{
              resourceId: artifact.id, name: artifact.name, source: preview.dataUrl, state: 'available',
            }} alt={artifact.name} data-pt-agent-artifact-preview={artifact.id}
              style={{ maxHeight: 480, objectFit: 'contain' }} />
              : <AudioPlayer resource={{
                resourceId: artifact.id, name: artifact.name, source: preview.dataUrl, state: 'available',
              }} label={artifact.name} data-pt-agent-artifact-preview={artifact.id} />
          )}
          {preview?.error && <Alert type="error" showIcon message={preview.error} />}
        </Flexbox>
      )}
      {!isMedia && artifact.toolSource?.role !== ToolArtifactRole.AFTER && currentConversationId === conversationId && (
        <div data-pt-agent-artifact-preview-state={preview?.loading ? 'loading' : preview?.text !== undefined ? 'ready' : 'unavailable'}>
          {preview?.text !== undefined && (
            <ArtifactDocumentReader key={viewKey} body={preview.text} name={artifact.name} contentType={preview.mimeType}
              bundle={artifact.resourceBundle} resources={preview.resources}
              range={preview.byteOffset !== undefined ? {
                byteOffset: preview.byteOffset, totalSize: preview.totalSize ?? artifact.size,
                previousByteOffset: preview.pageOffsets?.[preview.pageOffsets.indexOf(preview.byteOffset) - 1],
                nextByteOffset: preview.nextByteOffset, loading: busy,
                onRead: (offset) => void run(() => useChatArtifactStore.getState().preview(artifact, conversationId, offset)),
              } : undefined} />
          )}
          {preview?.error && <Alert type="error" showIcon message={preview.error} />}
        </div>
      )}

      {!isImage && isArtifactDocument(artifact.name) && conversationId
        && (!artifact.toolSource || artifact.toolSource.role === ToolArtifactRole.AFTER)
        && (!artifact.nativeSource || artifact.nativeSource.role === ToolArtifactRole.AFTER) && (
        <Flexbox horizontal gap={8}>
          <Button
            disabled={busy}
            data-pt-agent-artifact-save-version
            onClick={() => void run(() => saveVersion())}
          >
            {t('agent.portal.artifact.saveVersion')}
          </Button>
          <Dropdown
            trigger={['click']}
            disabled={busy}
            onOpenChange={(open) => {
              if (!open) return;
              const generation = scopeRef.current.generation;
              void useTaskArtifactStore.getState().loadArtifacts(conversationId).catch((cause) => {
                if (generation === scopeRef.current.generation
                  && epoch === useSessionStore.getState().sessionEpoch) {
                  setError(cause instanceof Error ? cause.message : String(cause));
                }
              });
            }}
            menu={{
              items: logicalArtifacts.map((target) => ({
                key: target.artifactId,
                label: <span data-pt-agent-artifact-revise-target={target.artifactId}>{target.name}</span>,
                onClick: () => void run(() => saveVersion(target)),
              })),
            }}
          >
            <Button disabled={busy} data-pt-agent-artifact-revise-menu>
              {t('agent.portal.artifact.saveRevision')}
            </Button>
          </Dropdown>
        </Flexbox>
      )}

      {!isMedia && artifact.toolSource?.role === ToolArtifactRole.AFTER && (
        <ToolSnapshotFeedback key={viewKey} artifact={artifact} />
      )}
      {!isMedia && artifact.toolSource?.role !== ToolArtifactRole.AFTER && (artifact.changeType || hasPatch) && <Flexbox gap={8} data-pt-agent-artifact-diff-state={diffState}>
        {artifact.diffTruncated && (
          <PeersAlert tone="warning" title={t('agent.portal.artifact.diffTruncated')} />
        )}
        {hasPatch ? (
          <CodeBlock
            code={artifact.unifiedDiff}
            language="diff"
            label={t('agent.portal.artifact.diffTitle')}
            copyLabel={t('agent.portal.artifact.copyDiff')}
            copiedLabel={t('agent.portal.artifact.diffCopied')}
          />
        ) : (
          <Typography.Text type="secondary">
            {t('agent.portal.artifact.diffUnavailable')}
          </Typography.Text>
        )}
        {artifact.beforeSha256 && (
          <Typography.Text
            type="secondary"
            style={{ fontSize: 12 }}
            title={artifact.beforeSha256}
          >
            {t('agent.portal.artifact.beforeDigest', { digest: artifact.beforeSha256.slice(0, 12) })}
          </Typography.Text>
        )}
      </Flexbox>}

      <Flexbox
        gap={8}
        style={{
          padding: 12,
          border: `1px solid ${token.colorBorderSecondary}`,
          borderRadius: token.borderRadius,
        }}
      >
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t('agent.portal.artifact.source')}
        </Typography.Text>
        <Typography.Text style={{ fontSize: 13 }}>
          {t('agent.portal.artifact.turn', { id: artifact.turnId })}
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t('agent.portal.artifact.toolCall', { id: artifact.toolCallId })}
        </Typography.Text>
      </Flexbox>

      {!artifact.localAvailable && !artifact.stationObjectRef && (
        <Alert
          type="info"
          showIcon
          message={t('agent.portal.artifact.originalDeviceHelp')}
        />
      )}
    </Flexbox>
  );
}
