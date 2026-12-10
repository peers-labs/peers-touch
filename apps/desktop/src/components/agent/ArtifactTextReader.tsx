import { useMemo, useState } from 'react';
import { Alert, Button, CodeBlock, CopyButton, DataTable, Segmented } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import { LazyMarkdown } from '../LazyMarkdown';
import { artifactDocumentLanguage } from '../../services/artifactDocument';
import { parseArtifactTable } from '@peers-touch/ui-composite/document-reader';
import { selectedCodeLines } from '../../services/workspaceSource';
import type { WorkspaceLineSelection } from '../../services/agentAttachments';

/** Presentation only: the caller supplies already authorized, original bytes. */
export function ArtifactTextReader({
  body, name, contentType, onSelectionChange, range, editor = false,
}: { body: string; name: string; contentType?: string;
  onSelectionChange?: (selection: WorkspaceLineSelection) => void;
  editor?: boolean;
  range?: {
    byteOffset: number; totalSize: number; previousByteOffset?: number; nextByteOffset?: number | null;
    loading: boolean; onRead: (byteOffset: number) => void;
  } }) {
  const { t } = useTranslation('chat');
  const [mode, setMode] = useState<'preview' | 'source'>(editor ? 'source' : 'preview');
  const [page, setPage] = useState(0);
  const language = artifactDocumentLanguage(name, contentType);
  const document = useMemo(() => {
    // Expensive structured rendering is bounded; source remains available.
    if (range) return {};
    if (body.length > 1_000_000) return { error: 'large' as const };
    try {
      if (language === 'csv' || language === 'tsv') {
        const rows = parseArtifactTable(body, language === 'csv' ? ',' : '\t');
        if (rows.length > 5000 || rows.some((row) => row.length > 200)) return { error: 'large' as const };
        return { rows };
      }
      if (language === 'json') return { formatted: JSON.stringify(JSON.parse(body), null, 2) };
      return {};
    } catch {
      return { error: 'invalid' as const };
    }
  }, [body, language, Boolean(range)]);
  const columns = useMemo(() => {
    if (!document.rows) return [];
    const width = document.rows.reduce((maximum, row) => Math.max(maximum, row.length), 0);
    return Array.from({ length: width }, (_, index) => ({
      id: String(index),
      label: document.rows?.[0]?.[index] || String(index + 1),
      renderCell: (row: { cells: string[] }) => row.cells[index] ?? '',
    }));
  }, [document.rows]);
  const sourceMode = Boolean(range) || mode === 'source';
  const display = sourceMode ? body : document.formatted ?? body;
  const lines = useMemo(() => display.split('\n'), [display]);
  const pageCount = range ? 1 : Math.ceil(lines.length / 500);
  const visiblePage = Math.min(page, pageCount - 1);
  const pageText = range ? body : lines.slice(visiblePage * 500, (visiblePage + 1) * 500).join('\n');
  return (
    <div data-pt-artifact-text-reader={sourceMode ? 'source' : 'preview'} data-pt-artifact-byte-offset={range?.byteOffset}>
      {!range && !editor && <Segmented
        label={t('chat.artifact.reader.view')}
        value={mode}
        onValueChange={setMode}
        options={[
          { value: 'preview', label: t('chat.artifact.reader.preview') },
          { value: 'source', label: t('chat.artifact.reader.source') },
        ]}
      />}
      {!editor && <CopyButton actionId="artifact.source.copy" text={body}
        label={t(range ? 'chat.artifact.reader.copyPage' : 'chat.artifact.reader.copy')}
        copiedLabel={t('chat.artifact.reader.copied')} emphasis="quiet" />}
      {!sourceMode && document.error && (
        <Alert tone="warning" title={t(`chat.artifact.reader.${document.error}`)} />
      )}
      {!sourceMode && language === 'markdown' && !document.error ? (
        <LazyMarkdown content={body} />
      ) : !sourceMode && document.rows ? (
        <DataTable
          key={name}
          rows={document.rows.slice(1).map((cells, index) => ({ cells, index }))}
          columns={columns}
          rowKey="index"
          pageSize={50}
          presentation="embedded"
          aria-label={name}
        />
      ) : (
        <div data-pt-artifact-source-first-line={visiblePage * 500 + 1}>
          <CodeBlock code={pageText} language={language} appearance={editor ? 'editor' : undefined}
            label={pageCount > 1 ? `${name}:${visiblePage * 500 + 1}–${Math.min((visiblePage + 1) * 500, lines.length)}` : name}
            lineNumbers={!range && visiblePage === 0}
            onMouseUp={(event) => {
              if (!sourceMode || range || !onSelectionChange) return;
              const selected = selectedCodeLines(event.currentTarget);
              if (selected) onSelectionChange({
                startLine: selected.startLine + visiblePage * 500, endLine: selected.endLine + visiblePage * 500,
              });
            }}
            copyLabel={t('chat.artifact.reader.copyPage')} copiedLabel={t('chat.artifact.reader.copied')} />
          {pageCount > 1 && (
            <div>
              <span>{t('chat.artifact.reader.page', { current: visiblePage + 1, count: pageCount })}</span>
              <Button actionId="artifact.source.previous" label={t('chat.artifact.reader.previous')}
                availability={visiblePage === 0 ? { kind: 'disabled', reason: t('chat.artifact.reader.previous') } : undefined}
                onActivate={() => setPage(visiblePage - 1)} />
              <Button actionId="artifact.source.next" label={t('chat.artifact.reader.next')}
                availability={visiblePage + 1 === pageCount ? { kind: 'disabled', reason: t('chat.artifact.reader.next') } : undefined}
                onActivate={() => setPage(visiblePage + 1)} />
            </div>
          )}
        </div>
      )}
      {range && (
        <div>
          <span>
            {range.byteOffset.toLocaleString()}–{(range.byteOffset + new TextEncoder().encode(body).length).toLocaleString()}
            {' / '}{range.totalSize.toLocaleString()} bytes
          </span>
          <Button actionId="artifact.range.previous" label={t('chat.artifact.reader.previous')}
            availability={range.previousByteOffset === undefined || range.loading
              ? { kind: 'disabled', reason: t('chat.artifact.reader.previous') } : undefined}
            onActivate={() => range.onRead(range.previousByteOffset ?? 0)} />
          <Button actionId="artifact.range.next" label={t('chat.artifact.reader.next')}
            availability={range.nextByteOffset == null || range.loading
              ? { kind: 'disabled', reason: t('chat.artifact.reader.next') } : undefined}
            onActivate={() => range.onRead(range.nextByteOffset ?? 0)} />
        </div>
      )}
    </div>
  );
}
