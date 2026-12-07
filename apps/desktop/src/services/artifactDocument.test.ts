import { describe, expect, it } from 'vitest';
import { artifactDocumentLanguage, artifactVersionExportName } from './artifactDocument';
import { parseArtifactTable } from '@peers-touch/ui-composite/document-reader';

describe('original document presentation', () => {
  it('reads quoted delimiters, escaped quotes and multiline UTF-8 cells without evaluating content', () => {
    expect(parseArtifactTable('name,value\r\n"名称","a,b"\r\n"line\nbreak","a""b"\r\nformula,=SUM(A1)\r\n', ','))
      .toEqual([['name', 'value'], ['名称', 'a,b'], ['line\nbreak', 'a"b'], ['formula', '=SUM(A1)']]);
    expect(parseArtifactTable('a\tb\n1\t2', '\t')).toEqual([['a', 'b'], ['1', '2']]);
    expect(() => parseArtifactTable('"unfinished', ',')).toThrow();
    expect(() => parseArtifactTable('"closed"x', ',')).toThrow();
  });

  it('uses the selected historical content type even after a logical artifact is renamed', () => {
    expect(artifactDocumentLanguage('renamed.md', 'application/json')).toBe('json');
    expect(artifactVersionExportName('renamed.md', 2, 'text/csv')).toBe('renamed-v2.csv');
    expect(artifactDocumentLanguage('events.jsonl')).toBe('jsonl');
    expect(artifactDocumentLanguage('handler.rs')).toBe('rust');
    expect(artifactDocumentLanguage('renamed.txt', 'text/html')).toBe('html');
    expect(artifactVersionExportName('renamed.txt', 2, 'text/html')).toBe('renamed-v2.html');
  });
});
