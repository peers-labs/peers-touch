import { useState } from 'react';
import { Alert, Button, CodeBlock } from '@peers-touch/ui';
import { FileText, Folder } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ToolCallInfo } from '../../store/chat';
import { useWorkspaceFsStore } from '../../store/workspaceFs';
import { useWorkbenchTabsStore } from '../../store/workbenchTabs';
import type { WorkspaceToolPresentation } from '../../services/toolWorkspacePresentation';
import { RustCommandException } from '../../services/desktop_api';
import { mapErrorToPresentation } from '../../services/errorPresenter';

export function WorkspaceToolReadCard({ tool, presentation }: {
  tool: ToolCallInfo; presentation: WorkspaceToolPresentation;
}) {
  const { t } = useTranslation('chat');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const open = async (path: string, kind: 'file' | 'directory') => {
    setBusy(true); setError('');
    try {
      await useWorkspaceFsStore.getState().openToolLocation(tool.id, path, kind);
      useWorkbenchTabsStore.getState().openTool('file');
    } catch (cause) {
      setError(cause instanceof RustCommandException
        ? mapErrorToPresentation(cause).message
        : t(cause instanceof Error ? cause.message : String(cause)));
    }
    finally { setBusy(false); }
  };
  const action = (path: string, kind: 'file' | 'directory', label: string) => (
    <Button actionId={`tool.workspace.open.${tool.id}.${path}`} label={label}
      emphasis="quiet" density="compact"
      availability={busy ? { kind: 'disabled', reason: t('chat.message.toolCall.workspace.opening') } : undefined}
      onActivate={(event) => { event.stopPropagation(); void open(path, kind); }} data-pt-tool-open-location={path} />
  );
  return <div className="sc-tool-stack sc-tool-subcard" data-pt-agent-tool={`workspace-${presentation.kind}`}
    data-pt-tool-read-bytes={presentation.kind === 'read' ? presentation.bytesRead : undefined}
    data-pt-tool-read-truncated={presentation.kind === 'read' ? String(presentation.truncated) : undefined}
    data-pt-tool-read-missing={presentation.kind === 'read' ? String(presentation.missing) : undefined}>
    <div className="sc-tool-row sc-tool-subcard__head sc-tool-location-head">
      {presentation.kind === 'read' ? <FileText size={13} /> : <Folder size={13} />}
      <span className="sc-tool-location-head__label">{t(`chat.message.toolCall.workspace.${presentation.kind}`)}</span>
      <code className="sc-tool-code sc-tool-location-head__path" title={presentation.path}>{presentation.path}</code>
      {(presentation.kind !== 'read' || !presentation.missing)
        && action(presentation.path, presentation.kind === 'read' ? 'file' : 'directory',
          t('chat.message.toolCall.workspace.openCurrent'))}
    </div>
    {presentation.kind === 'read' ? <>
      {presentation.missing
        ? <Alert tone="warning" title={presentation.error} />
        : <CodeBlock code={presentation.content ?? ''} data-pt-tool-read-content />}
      {presentation.bytesRead !== undefined && <span className="sc-tool-meta">
        {t('chat.message.toolCall.workspace.bytesRead', { count: presentation.bytesRead })}
      </span>}
      {presentation.truncated && <Alert tone="warning" title={t('chat.message.toolCall.workspace.readTruncated')} />}
    </> : <>
      <span className="sc-tool-meta">{t('chat.message.toolCall.workspace.entries', { count: presentation.entries.length })}</span>
      {presentation.entries.map((entry) => <div className="sc-tool-row" key={entry.path}>
        {entry.kind === 'directory' ? <Folder size={13} /> : <FileText size={13} />}
        {action(entry.path, entry.kind, entry.name)}
        <span className="sc-tool-meta">{entry.size.toLocaleString()} B</span>
      </div>)}
    </>}
    {error && <Alert tone="danger" title={error} />}
  </div>;
}
