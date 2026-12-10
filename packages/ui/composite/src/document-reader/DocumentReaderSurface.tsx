import { useMemo, useState, type ReactNode } from 'react';
import { Alert, Button, CodeBlock, CopyButton, DataTable, Flex, HtmlPreview, Segmented, Text } from '@peers-touch/ui';
import './document-reader.css';

export interface OriginalArtifactResource {
  path: string;
  name: string;
  mimeType: string;
  size: bigint;
  sha256: string;
  stationObjectRef: string;
}

export interface OriginalArtifactBundle {
  entryPath: string;
  sha256: string;
  resources: OriginalArtifactResource[];
}

export interface OriginalArtifactResourceBody {
  resource?: OriginalArtifactResource;
  body: Uint8Array;
}

export type RenderOriginalHtmlPreview = (
  body: string,
  bundle: OriginalArtifactBundle,
  resources: OriginalArtifactResourceBody[],
) => string;

export interface DocumentReaderProps {
  body: string;
  name: string;
  language: string;
  bundle?: OriginalArtifactBundle;
  resources?: OriginalArtifactResourceBody[];
  renderHtmlPreview: RenderOriginalHtmlPreview;
  t: (key: string, values?: Record<string, number>) => string;
  markdown: (body: string) => ReactNode;
  onSourceSelection?: (element: HTMLElement, firstLine: number) => void;
  /** Workspace source reading keeps exact bytes and quiet editor chrome. */
  editor?: boolean;
  range?: {
    byteOffset: number; totalSize: number; previousByteOffset?: number; nextByteOffset?: number | null;
    loading: boolean; onRead: (byteOffset: number) => void;
  };
}

/** Presentation only. Original bytes and their authorization belong to the caller. */
export function DocumentReaderSurface({
  body, name, language, bundle, resources = [], renderHtmlPreview, t, markdown,
  onSourceSelection, range, editor = false,
}: DocumentReaderProps) {
  const [mode, setMode] = useState<'preview' | 'source'>(editor ? 'source' : 'preview');
  const [page, setPage] = useState(0);
  const document = useMemo(() => {
    if (range) return {};
    if (body.length > 1_000_000 && language !== 'html') return { error: 'large' };
    try {
      if (language === 'html' || language === 'htm') {
        return { html: renderHtmlPreview(body, bundle ?? { entryPath: name, sha256: '', resources: [] }, resources) };
      }
      if (language === 'csv' || language === 'tsv') {
        const rows = parseArtifactTable(body, language === 'csv' ? ',' : '\t');
        if (rows.length > 5000 || rows.some(row => row.length > 200)) return { error: 'large' };
        return { rows };
      }
      if (language === 'json') return { formatted: JSON.stringify(JSON.parse(body), null, 2) };
      return {};
    } catch (cause) {
      return { error: language === 'html' || language === 'htm' ? 'htmlUnavailable' : 'invalid',
        reason: cause instanceof Error ? cause.message : String(cause) };
    }
  }, [body, name, language, bundle, resources, renderHtmlPreview, Boolean(range)]);
  const columns = useMemo(() => {
    if (!document.rows) return [];
    const width = document.rows.reduce((maximum, row) => Math.max(maximum, row.length), 0);
    return Array.from({ length: width }, (_, index) => ({
      id: String(index), label: document.rows?.[0]?.[index] || String(index + 1),
      renderCell: (row: { cells: string[] }) => row.cells[index] ?? '',
    }));
  }, [document.rows]);
  const sourceMode = editor || Boolean(range) || mode === 'source';
  const display = sourceMode ? body : document.formatted ?? body;
  const lines = useMemo(() => display.split('\n'), [display]);
  const pageCount = range ? 1 : Math.max(1, Math.ceil(lines.length / 500));
  const visiblePage = Math.min(page, pageCount - 1);
  const pageText = range ? body : lines.slice(visiblePage * 500, (visiblePage + 1) * 500).join('\n');
  return <div className="ptc-document-reader" data-pt-artifact-text-reader={sourceMode ? 'source' : 'preview'}
    data-pt-artifact-byte-offset={range?.byteOffset}>
    {!editor && <Flex direction="row" align="center" gap={8} className="ptc-document-reader__controls">
      {!range && <Segmented label={t('view')} value={mode} onValueChange={setMode}
        options={[{ value: 'preview', label: t('preview') }, { value: 'source', label: t('source') }]} />}
      <CopyButton actionId="artifact.source.copy" text={body} label={t(range ? 'copyPage' : 'copy')}
        copiedLabel={t('copied')} emphasis="quiet" />
    </Flex>}
    {!sourceMode && document.error && <Alert tone="warning" title={t(document.error)} description={document.reason} />}
    {!sourceMode && document.html !== undefined
      ? <HtmlPreview html={document.html} label={name} height={360} resources="embedded" />
      : !sourceMode && language === 'markdown' && !document.error ? markdown(body)
        : !sourceMode && document.rows ? <DataTable key={name}
          rows={document.rows.slice(1).map((cells, index) => ({ cells, index }))}
          columns={columns} rowKey="index" pageSize={50} presentation="embedded" aria-label={name} />
          : <div data-pt-artifact-source-first-line={visiblePage * 500 + 1}>
            <CodeBlock code={pageText} language={language} appearance={editor ? 'editor' : undefined}
              label={pageCount > 1 ? `${name}:${visiblePage * 500 + 1}–${Math.min((visiblePage + 1) * 500, lines.length)}` : name}
              lineNumbers={!range && visiblePage === 0}
              onMouseUp={event => {
                if (sourceMode && !range) onSourceSelection?.(event.currentTarget, visiblePage * 500 + 1);
              }} copyLabel={t('copyPage')} copiedLabel={t('copied')} />
            {pageCount > 1 && <Flex direction="row" align="center" gap={8}>
              <Text>{t('page', { current: visiblePage + 1, count: pageCount })}</Text>
              <Button actionId="artifact.source.previous" label={t('previous')}
                availability={visiblePage === 0 ? { kind: 'disabled', reason: t('previous') } : undefined}
                onActivate={() => setPage(visiblePage - 1)} />
              <Button actionId="artifact.source.next" label={t('next')}
                availability={visiblePage + 1 === pageCount ? { kind: 'disabled', reason: t('next') } : undefined}
                onActivate={() => setPage(visiblePage + 1)} />
            </Flex>}
          </div>}
    {range && <Flex direction="row" align="center" gap={8} className="ptc-document-reader__pages">
      <Text>{range.byteOffset.toLocaleString()}–{(range.byteOffset + new TextEncoder().encode(body).length).toLocaleString()}
        {' / '}{range.totalSize.toLocaleString()} bytes</Text>
      <Button actionId="artifact.range.previous" label={t('previous')}
        availability={range.previousByteOffset === undefined || range.loading
          ? { kind: 'disabled', reason: t('previous') } : undefined}
        onActivate={() => range.onRead(range.previousByteOffset ?? 0)} />
      <Button actionId="artifact.range.next" label={t('next')}
        availability={range.nextByteOffset == null || range.loading
          ? { kind: 'disabled', reason: t('next') } : undefined}
        onActivate={() => range.onRead(range.nextByteOffset ?? 0)} />
    </Flex>}
  </div>;
}

/** Parse document cells without evaluating spreadsheet formulas. */
export function parseArtifactTable(body: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, closed = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quoted) {
      if (char === '"' && body[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') { quoted = false; closed = true; }
      else cell += char;
    } else if (char === '"' && cell === '' && !closed) quoted = true;
    else if (char === delimiter || char === '\r' || char === '\n') {
      row.push(cell); cell = ''; closed = false;
      if (char !== delimiter) {
        rows.push(row); row = [];
        if (char === '\r' && body[index + 1] === '\n') index += 1;
      }
    } else {
      if (closed || char === '"') throw new Error('invalid_delimited_document');
      cell += char;
    }
  }
  if (quoted) throw new Error('unterminated_quoted_cell');
  if (cell || row.length || closed) rows.push([...row, cell]);
  return rows;
}
