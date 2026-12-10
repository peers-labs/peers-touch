import { useEffect, useMemo, useState } from 'react';
import { ActionGroup, Alert, Button, CodeBlock, Field, NumberField, Segmented, TextArea } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import { ToolArtifactRole } from '../../gen/proto/domain/agent/agent_pb';
import { useChatArtifactStore, type ChatFileArtifact } from '../../store/chatArtifacts';
import { useChatStore } from '../../store/chat';
import { selectedCodeLines, workspaceDiffLines } from '../../services/workspaceSource';
import type { WorkspaceLineSelection } from '../../services/agentAttachments';
import { ArtifactDocumentReader } from './ArtifactDocumentReader';

/** The Portal selects original snapshot coordinates; the existing draft owner
 * receives feedback and the existing Send/queue/direction command submits it. */
export function ToolSnapshotFeedback({ artifact }: { artifact: ChatFileArtifact }) {
  const { t } = useTranslation(['chat', 'agent']);
  const artifacts = useChatArtifactStore((state) => state.byConversationId[artifact.conversationId]);
  const snapshots = useMemo(() => (artifacts ?? []).filter((row) => {
    const source = row.toolSource, original = artifact.toolSource;
    return source && original && source.toolCallId === original.toolCallId
      && source.requestId === original.requestId && source.attemptId === original.attemptId
      && source.fencingToken === original.fencingToken && source.deviceId === original.deviceId
      && source.capabilitySessionId === original.capabilitySessionId
      && [ToolArtifactRole.BEFORE, ToolArtifactRole.AFTER].includes(source.role);
  }), [artifacts, artifact]);
  const [side, setSide] = useState('after');
  const [selection, setSelection] = useState<WorkspaceLineSelection>({ startLine: 1, endLine: 1 });
  const [comment, setComment] = useState('');
  const [fromDiff, setFromDiff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [staged, setStaged] = useState(false);
  const role = side === 'before' ? ToolArtifactRole.BEFORE : ToolArtifactRole.AFTER;
  const selected = snapshots.find((row) => row.toolSource?.role === role);
  const preview = useChatArtifactStore((state) => selected ? state.previews[selected.id] : undefined);
  useEffect(() => {
    if (!selected) return;
    let retired = false;
    void useChatArtifactStore.getState().preview(selected, artifact.conversationId).catch((cause) => {
      if (!retired) setError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => { retired = true; };
  }, [selected?.id, artifact.conversationId]);
  const rows = useMemo(() => workspaceDiffLines(artifact.unifiedDiff), [artifact.unifiedDiff]);
  const valid = Number.isSafeInteger(selection.startLine) && selection.startLine > 0
    && Number.isSafeInteger(selection.endLine) && selection.endLine >= selection.startLine;
  const reason = busy ? t('chat.input.attachmentUploading')
    : !selected ? t('chat.input.sourceSnapshotUnavailable')
      : !valid ? t('chat.input.invalidLineRange') : '';
  const stage = async () => {
    if (!selected || busy) return;
    setBusy(true); setError(''); setStaged(false);
    try {
      await useChatStore.getState().stageArtifactSelection(
        selected, selection, comment, fromDiff ? artifact.unifiedDiff : undefined,
      );
      setComment(''); setStaged(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  return <div data-pt-agent-snapshot-feedback={artifact.id}>
    <ActionGroup label={t('chat.input.sourceActions')}>
      <Segmented label={t('chat.input.sourceSide')} value={side}
        onValueChange={(value) => { setSide(value); setFromDiff(false); }}
        options={[
          { value: 'before', label: t('chat.input.sourceBefore') },
          { value: 'after', label: t('chat.input.sourceAfter') },
        ]} />
      <Field label={t('chat.input.sourceStartLine')}>
        <NumberField min={1} value={selection.startLine} onValueChange={(value) => {
          setSelection((current) => ({ ...current, startLine: value ?? 0 })); setFromDiff(false);
        }} />
      </Field>
      <Field label={t('chat.input.sourceEndLine')}>
        <NumberField min={1} value={selection.endLine} onValueChange={(value) => {
          setSelection((current) => ({ ...current, endLine: value ?? 0 })); setFromDiff(false);
        }} />
      </Field>
      <Button actionId="artifact.snapshot.feedback" label={t('chat.input.attachSelectedLines')}
        availability={reason ? { kind: 'disabled', reason } : undefined} onActivate={() => void stage()} />
    </ActionGroup>
    <Field label={t('chat.input.sourceComment')}>
      <TextArea value={comment} onValueChange={setComment} />
    </Field>
    {error && <Alert tone="danger" title={t(error, { ns: ['chat', 'agent'] })} />}
    {staged && <Alert tone="success" title={t('chat.input.sourceStaged')} />}
    {artifact.diffTruncated && <Alert tone="warning"
      title={t('agent.portal.artifact.diffTruncated', { ns: 'agent' })} />}
    {artifact.unifiedDiff && <CodeBlock code={artifact.unifiedDiff} language="diff"
      data-pt-agent-artifact-diff-state={artifact.diffTruncated ? 'truncated' : 'complete'}
      label={t('chat.workbench.file.changes')} onMouseUp={(event) => {
        const range = selectedCodeLines(event.currentTarget);
        if (!range) return;
        const chosen = rows.slice(range.startLine - 1, range.endLine);
        const before = chosen.some((row) => row.oldLine !== undefined && row.newLine === undefined);
        const lines = chosen.map((row) => before ? row.oldLine : row.newLine)
          .filter((line): line is number => line !== undefined);
        if (!lines.length) return;
        setSide(before ? 'before' : 'after');
        setSelection({ startLine: Math.min(...lines), endLine: Math.max(...lines) }); setFromDiff(true);
      }} />}
    {preview?.error && <Alert tone="danger" title={preview.error} />}
    {preview?.text !== undefined && selected && <ArtifactDocumentReader key={selected.id}
      body={preview.text} name={selected.name} contentType={preview.mimeType}
      bundle={selected.resourceBundle} resources={preview.resources}
      onSelectionChange={preview.byteOffset === undefined
        ? (range) => { setSelection(range); setFromDiff(false); } : undefined}
      range={preview.byteOffset !== undefined ? {
        byteOffset: preview.byteOffset, totalSize: preview.totalSize ?? selected.size,
        previousByteOffset: preview.pageOffsets?.[preview.pageOffsets.indexOf(preview.byteOffset) - 1],
        nextByteOffset: preview.nextByteOffset, loading: preview.loading,
        onRead: (offset) => void useChatArtifactStore.getState().preview(
          selected, artifact.conversationId, offset,
        ).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause))),
      } : undefined} />}
  </div>;
}
