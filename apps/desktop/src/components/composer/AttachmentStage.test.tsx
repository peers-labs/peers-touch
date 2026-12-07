// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../../../packages/locales/en/chat.json';
import zh from '../../../../../packages/locales/zh-CN/chat.json';
import type { AgentAttachmentDraft } from './useAgentAttachmentDrafts';
import { AttachmentStage } from './AttachmentStage';

const locale = vi.hoisted(() => ({ messages: {} as Record<string, string> }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => locale.messages[key] ?? key }),
}));

describe.each([['en', en], ['zh-CN', zh]] as const)('original source labels in %s', (_, messages) => {
  it.each([
    ['AGENT_ATTACHMENT_SOURCE_SIDE_WORKTREE', 'chat.input.sourceWorktree'],
    ['AGENT_ATTACHMENT_SOURCE_SIDE_BASE', 'chat.input.sourceBase'],
    ['AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE', 'chat.input.sourceBefore'],
    ['AGENT_ATTACHMENT_SOURCE_SIDE_AFTER', 'chat.input.sourceAfter'],
  ] as const)('shows the actual %s source on the pending attachment', (side, label) => {
    locale.messages = messages;
    const draft: AgentAttachmentDraft = {
      id: 'original-selection', name: 'summary.md', mimeType: 'text/plain',
      size: 16, previewUrl: null, status: 'ready', progress: 100,
      source: {
        workspace_relative_path: 'summary.md', source_sha256: 'a'.repeat(64),
        side, source_revision: side === 'AGENT_ATTACHMENT_SOURCE_SIDE_BASE' ? 'git-base' : '',
        start_line: 3, end_line: 3,
        ...(['AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE', 'AGENT_ATTACHMENT_SOURCE_SIDE_AFTER'].includes(side)
          ? { source_artifact_id: 'original-snapshot' } : {}),
      },
    };
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<AttachmentStage drafts={[draft]} onRemove={() => undefined} />);
    expect(host.querySelector(`[data-pt-agent-attachment-source-side="${side}"]`)?.textContent)
      .toBe(messages[label]);
    expect(host.textContent).toContain('summary.md:3–3');
  });
});

it('retains the original readable filename when an immutable version has no workspace side', () => {
  const draft: AgentAttachmentDraft = {
    id: 'original-attachment', name: 'report-v1-original.txt', mimeType: 'text/plain',
    size: 32, previewUrl: null, status: 'ready', progress: 100,
    source: {
      logical_artifact_version_id: 'original-v1', source_sha256: 'a'.repeat(64),
      workspace_relative_path: '', side: 'AGENT_ATTACHMENT_SOURCE_SIDE_UNSPECIFIED',
      source_revision: '', start_line: 0, end_line: 0,
    },
  };
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<AttachmentStage drafts={[draft]} onRemove={() => undefined} />);
  expect(host.querySelector('[title="report-v1-original.txt"]')?.textContent).toBe('report-v1-original.txt');
  expect(host.querySelector('[data-pt-agent-attachment-source-side]')).toBeNull();
  expect(host.textContent).toContain('32 B');
  expect(host.textContent).not.toContain('undefined');
});
