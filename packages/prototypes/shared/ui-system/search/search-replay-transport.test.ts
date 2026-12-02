import { execFileSync } from 'node:child_process';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import contract from './search-replay-transport.json';
import { decodeSearchTransport, encodeSearchTransport } from './search-replay-transport';

describe('original Search public-field transport', () => {
  const fixture = () => ({
    ...Object.fromEntries(Object.keys(contract.fields).map(field => [field, `original-${field}`])),
    nested: { rowKey: 'second-row', selectedKey: null },
    context: { anchorRowKey: 'visible-anchor', selectedRowKey: 'first-row', scrollTop: 17 },
    model: { groups: [{ key: 'messages', labelKey: 'label', rows: [{ rowKey: 'first-row' }] }] },
    unmapped: 'unclassified-field',
  });
  it('round trips exact identities without mutating input or renaming unknown fields', () => {
    const value = fixture(), before = JSON.stringify(value);
    const transport = encodeSearchTransport(value);
    expect(decodeSearchTransport(transport)).toEqual(value);
    expect(JSON.stringify(value)).toBe(before);
    expect((transport.payload as Record<string, unknown>).unmapped).toBe('unclassified-field');
  });
  it('decodes every public field after the real Python evidence writer and redactor', () => {
    const value = fixture();
    const source = [
      'import json, os, sys, tempfile',
      'from pathlib import Path',
      'from types import SimpleNamespace',
      'from unittest.mock import patch',
      'from tooling.acceptance.core.evidence_store import EvidenceStore',
      'from tooling.acceptance.gates.chat.device_search_fixture import REPO_ROOT, persist_fixture_artifact',
      'value = json.loads(sys.stdin.read())',
      'with tempfile.TemporaryDirectory() as root:',
      '    store = EvidenceStore(Path(root), worktree=REPO_ROOT)',
      '    with store.begin_run("test-search-transport", source={}) as run:',
      '        run.configure_redaction(("synthetic-credential-canary",))',
      '        gate = SimpleNamespace(gate_id=run.gate_id, report=SimpleNamespace(evidence={}))',
      '        with patch.dict(os.environ, run.subprocess_environment()):',
      '            ref = persist_fixture_artifact(gate, "roundtrip", value)',
      '        sys.stdout.write((run.run_dir / ref["path"]).read_text())',
    ].join('\n');
    const bytes = execFileSync(process.env.PT_ACCEPTANCE_PYTHON ?? 'python3', ['-c', source], {
      cwd: fileURLToPath(new NodeURL('../../../../../', import.meta.url)),
      input: JSON.stringify(value), encoding: 'utf-8',
    });
    expect(JSON.parse(bytes)).toEqual(encodeSearchTransport(value));
    expect(decodeSearchTransport(JSON.parse(bytes))).toEqual(value);
  });
  it.each([
    { rowKey: 'one', rowId: 'two' }, { rowKey: {} },
    { context: { anchorRowKey: 'one', anchorRowId: 'two' } },
    { context: { anchorRowKey: {} } },
    { model: { groups: [{ key: 'one', groupId: 'two' }] } },
  ])('rejects conflicting or non-text public identifiers %j', value => {
    expect(() => encodeSearchTransport(value)).toThrow('INVALID_SEARCH_TRANSPORT');
  });
  it.each([
    {}, { artifactKind: 'search-replay-transport', payload: null },
    { artifactKind: 'search-replay-transport', payload: {}, extra: true },
    { artifactKind: 'search-replay-transport', payload: { rowKey: 'unencoded' } },
    { artifactKind: 'search-replay-transport', payload: { rowId: '[REDACTED]' } },
    { artifactKind: 'search-replay-transport', payload: { context: { anchorRowKey: 'unencoded' } } },
    { artifactKind: 'search-replay-transport', payload: { context: { anchorRowId: '[REDACTED]' } } },
    { artifactKind: 'search-replay-transport', payload: { model: { groups: [{ key: 'unencoded' }] } } },
  ])('rejects an unqualified wire envelope %j', value => {
    expect(() => decodeSearchTransport(value)).toThrow('INVALID_SEARCH_TRANSPORT');
  });
});
