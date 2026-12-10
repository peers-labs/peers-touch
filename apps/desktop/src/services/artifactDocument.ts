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
    'application/toml': 'toml', 'application/xml': 'xml', 'text/html': 'html',
  };
  if (formats[contentType ?? '']) return formats[contentType ?? ''];
  if (extension === 'jsonl' || extension === 'ndjson') return 'jsonl';
  return aliases[extension] ?? (DOCUMENT_EXTENSIONS.has(extension) ? extension : 'text');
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
    'text/html': '.html',
  };
  const extension = versionExtension[contentType ?? ''] ?? (dot > 0 ? name.slice(dot) : '.txt');
  return dot > 0
    ? `${name.slice(0, dot)}-v${sequence}${extension}`
    : `${name}-v${sequence}${extension}`;
}
