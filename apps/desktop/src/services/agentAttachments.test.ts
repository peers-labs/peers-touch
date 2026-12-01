import { File as NodeFile } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectWorkspaceLines, toolSnapshotAttachment, uploadAgentAttachmentFile, workspaceSnapshotAttachment } from './agentAttachments';
import { api } from './desktop_api';

vi.mock('./desktop_api', () => ({
  api: { ossUploadAgentAttachmentBytes: vi.fn() },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('does not upload original version bytes when its session retires during file reading', async () => {
  vi.stubGlobal('File', NodeFile);
  const file = new File(['original version'], 'summary-v1.md', { type: 'text/plain' });
  let release!: (bytes: ArrayBuffer) => void;
  const reading = new Promise<ArrayBuffer>((resolve) => { release = resolve; });
  const arrayBuffer = vi.spyOn(file, 'arrayBuffer').mockReturnValue(reading);
  let current = true;
  const upload = uploadAgentAttachmentFile({
    conversationId: 'original-target',
    assertCurrent: () => {
      if (!current) throw new Error('retired session');
    },
  }, file);
  expect(arrayBuffer).toHaveBeenCalledOnce();
  current = false;
  release(new TextEncoder().encode('original version').buffer);
  await expect(upload).rejects.toThrow('retired session');
  expect(api.ossUploadAgentAttachmentBytes).not.toHaveBeenCalled();
});

describe('exact file input capture', () => {
  it('pins tool deletion lines to Before without claiming a Git base', async () => {
    vi.stubGlobal('File', NodeFile);
    const result = toolSnapshotAttachment({
      id: 'original-before', name: 'a.rs', sha256: 'a'.repeat(64), side: 'before',
    }, 'src/a.rs', '\ufefffirst\r\n二\r\nlast', { startLine: 2, endLine: 2 });
    expect(result.source).toMatchObject({
      side: 'AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE', source_artifact_id: 'original-before',
      source_revision: '', source_sha256: 'a'.repeat(64), start_line: 2, end_line: 2,
    });
    expect(new Uint8Array(await result.file.arrayBuffer())).toEqual(new TextEncoder().encode('二\r\n'));
  });
  it('keeps CRLF, Unicode and selected final terminators', () => {
    expect(selectWorkspaceLines('\u{feff}one\r\n二\r\nthree', { startLine: 1, endLine: 2 }))
      .toBe('\u{feff}one\r\n二\r\n');
    expect(selectWorkspaceLines('a\n\nb\n', { startLine: 2, endLine: 3 })).toBe('\nb\n');
  });
  it('rejects nonexistent or fractional coordinates and empty selections', () => {
    for (const selection of [
      { startLine: 0, endLine: 1 }, { startLine: 2, endLine: 1 },
      { startLine: 1.5, endLine: 2 }, { startLine: 1, endLine: 3 },
    ]) expect(() => selectWorkspaceLines('a\nb\n', selection)).toThrow();
    expect(() => selectWorkspaceLines('', { startLine: 1, endLine: 1 })).toThrow();
  });
  it('captures a selected base revision with full-source hash and exact attachment bytes', async () => {
    vi.stubGlobal('File', NodeFile);
    const result = workspaceSnapshotAttachment({
      path: 'src/name with spaces.rs', root: '/granted', content: 'first\r\n二\r\nlast',
      sha256: 'a'.repeat(64), side: 'base', revision: 'b'.repeat(40), size: 18, truncated: false,
    }, { startLine: 2, endLine: 2 });
    expect(result.source).toEqual({
      workspace_relative_path: 'src/name with spaces.rs', source_sha256: 'a'.repeat(64),
      side: 'AGENT_ATTACHMENT_SOURCE_SIDE_BASE', source_revision: 'b'.repeat(40), start_line: 2, end_line: 2,
    });
    expect(new Uint8Array(await result.file.arrayBuffer())).toEqual(new TextEncoder().encode('二\r\n'));
    expect(result.file.name).toBe('name with spaces.rs');
  });
});
