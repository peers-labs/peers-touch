import { useMemo, useState } from 'react';
import { ActionGroup, Alert, Button, CodeBlock, Collapsible, Field, NumberField, Segmented } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import { ArtifactDocumentReader } from '../../ArtifactDocumentReader';
import { useWorkspaceFsStore, type OpenedFile } from '../../../../store/workspaceFs';
import { selectedCodeLines, workspaceDiffLines } from '../../../../services/workspaceSource';
import type { WorkspaceLineSelection } from '../../../../services/agentAttachments';

/** Selection is view state; the existing workspace/composer owners stage bytes. */
export function WorkspaceFileContent({ opened }: { opened: OpenedFile }) {
  const { t } = useTranslation('chat');
  const stage = useWorkspaceFsStore((state) => state.stageSelection);
  const staging = useWorkspaceFsStore((state) => state.staging);
  const error = useWorkspaceFsStore((state) => state.stagingError);
  const staged = useWorkspaceFsStore((state) => state.staged);
  const [selection, setSelection] = useState<WorkspaceLineSelection>({ startLine: 1, endLine: 1 });
  const [side, setSide] = useState<'worktree' | 'base'>(opened.side);
  const [fromDiff, setFromDiff] = useState(false);
  const [diffPage, setDiffPage] = useState(0);
  const diffRows = useMemo(() => workspaceDiffLines(opened.diff), [opened.diff]);
  const diffPageCount = Math.ceil(diffRows.length / 500);
  const valid = Number.isSafeInteger(selection.startLine) && Number.isSafeInteger(selection.endLine)
    && selection.startLine > 0 && selection.endLine >= selection.startLine;
  const stageReason = staging ? t('chat.input.attachmentUploading')
    : !valid ? t('chat.input.invalidLineRange')
      : side === 'base' && !opened.baseRevision ? t('chat.input.sourceBaseUnavailable') : '';
  return (
    <div>
      <div data-pt-workspace-file-content>
        <ArtifactDocumentReader body={opened.content} name={opened.path} editor

          onSelectionChange={selected => {
            setSelection(selected); setSide(opened.side); setFromDiff(false);
          }} />
      </div>
      <Collapsible title={t('chat.input.sourceActions')} keepMounted={false}>
      <ActionGroup label={t('chat.input.sourceActions')}>
        <Button actionId="workspace.file.attach" label={t('chat.input.attachWholeFile')} emphasis="quiet"
          availability={staging ? { kind: 'disabled', reason: t('chat.input.attachmentUploading') } : undefined}
          onActivate={() => void stage(undefined, opened.side)} />
        <Segmented label={t('chat.input.sourceSide')} value={side}
          onValueChange={(value) => { setSide(value); setFromDiff(false); }}
          options={[
            { value: 'worktree', label: t('chat.input.sourceWorktree') },
            { value: 'base', label: t('chat.input.sourceBase') },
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
        <Button actionId="workspace.file.attachLines" label={t('chat.input.attachSelectedLines')}
          availability={stageReason ? { kind: 'disabled', reason: stageReason } : undefined}
          onActivate={() => void stage(selection, side, fromDiff)} />
      </ActionGroup>
      {error && <Alert tone="danger" title={t(error)} />}
      {staged && <Alert tone="success" title={t('chat.input.sourceStaged')} />}
      {opened.diff && (
        <div>
        <CodeBlock data-pt-workspace-file-diff code={diffRows.slice(diffPage * 500, (diffPage + 1) * 500).map((row) => row.text).join('\n')} language="diff"
          label={t('chat.workbench.file.changes')} onMouseUp={(event) => {
            const selected = selectedCodeLines(event.currentTarget);
            if (!selected) return;
            const rows = diffRows.slice(diffPage * 500 + selected.startLine - 1, diffPage * 500 + selected.endLine);
            const selectedSide = rows.some((row) => row.oldLine !== undefined && row.newLine === undefined)
              ? 'base' : 'worktree';
            const lines = rows.map((row) => selectedSide === 'base' ? row.oldLine : row.newLine)
              .filter((line): line is number => line !== undefined);
            if (!lines.length) return;
            setSelection({ startLine: Math.min(...lines), endLine: Math.max(...lines) });
            setSide(selectedSide); setFromDiff(true);
          }} />
        {diffPageCount > 1 && <ActionGroup label={t('chat.workbench.file.changes')}>
          <span>{t('chat.artifact.reader.page', { current: diffPage + 1, count: diffPageCount })}</span>
          <Button actionId="workspace.diff.previous" label={t('chat.artifact.reader.previous')}
            availability={diffPage === 0 ? { kind: 'disabled', reason: t('chat.artifact.reader.previous') } : undefined}
            onActivate={() => setDiffPage(diffPage - 1)} />
          <Button actionId="workspace.diff.next" label={t('chat.artifact.reader.next')}
            availability={diffPage + 1 === diffPageCount ? { kind: 'disabled', reason: t('chat.artifact.reader.next') } : undefined}
            onActivate={() => setDiffPage(diffPage + 1)} />
        </ActionGroup>}
        </div>
      )}
      </Collapsible>
    </div>
  );
}
