// Presentation of the original version owner's supported document formats.
// Station independently validates the settled source, bytes and receipt.
const DOCUMENT_EXTENSIONS = new Set([
  'md', 'markdown', 'txt', 'log', 'csv', 'tsv', 'json', 'jsonl', 'ndjson',
  'yaml', 'yml', 'toml', 'xml', 'go', 'rs', 'js', 'jsx', 'ts', 'tsx', 'mjs',
  'cjs', 'py', 'rb', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'hpp', 'cs',
  'sh', 'bash', 'sql', 'css', 'scss', 'html', 'htm', 'vue', 'svelte', 'ini', 'conf',
]);

export function isArtifactDocument(name: string): boolean {
  if (!name || /[/\\\0]/.test(name)) return false;
  const dot = name.lastIndexOf('.');
  return dot >= 0 && DOCUMENT_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

export function artifactDocumentLanguage(name: string, contentType?: string): string {
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const aliases: Record<string, string> = {
    md: 'markdown', yml: 'yaml', jsonl: 'json', ndjson: 'json', rs: 'rust',
    py: 'python', sh: 'bash', h: 'c', hpp: 'cpp', kt: 'kotlin', cs: 'csharp',
  };
  const formats: Record<string, string> = {
    'text/markdown': 'markdown', 'text/csv': 'csv', 'text/tab-separated-values': 'tsv',
    'application/json': 'json', 'application/x-ndjson': 'jsonl', 'application/yaml': 'yaml',
    'application/toml': 'toml', 'application/xml': 'xml',
  };
  if (formats[contentType ?? '']) return formats[contentType ?? ''];
  if (extension === 'jsonl' || extension === 'ndjson') return 'jsonl';
  return aliases[extension] ?? (DOCUMENT_EXTENSIONS.has(extension) ? extension : 'text');
}

/** Parse document data, never spreadsheet formulas or executable HTML. */
export function parseArtifactTable(body: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let closed = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quoted) {
      if (char === '"' && body[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') { quoted = false; closed = true; }
      else cell += char;
    } else if (char === '"' && cell === '' && !closed) {
      quoted = true;
    } else if (char === delimiter || char === '\r' || char === '\n') {
      row.push(cell);
      cell = '';
      closed = false;
      if (char !== delimiter) {
        rows.push(row);
        row = [];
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

export function artifactVersionExportName(name: string, sequence: number, contentType?: string): string {
  const dot = name.lastIndexOf('.');
  const versionExtension: Record<string, string> = {
    'text/markdown': '.md',
    'text/csv': '.csv',
    'text/tab-separated-values': '.tsv',
    'application/json': '.json',
    'application/x-ndjson': '.jsonl',
    'application/yaml': '.yaml',
    'application/toml': '.toml',
    'application/xml': '.xml',
  };
  const extension = versionExtension[contentType ?? ''] ?? (dot > 0 ? name.slice(dot) : '.txt');
  return dot > 0
    ? `${name.slice(0, dot)}-v${sequence}${extension}`
    : `${name}-v${sequence}${extension}`;
}
