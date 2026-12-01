import { useState } from 'react';
import { Plug, Plus } from 'lucide-react';
import { Button, IconButton, Switch, Tag } from '@peers-touch/ui';
import { useT } from '../../prefs';
import { SettingsSection } from '../SettingsPrimitives';
import { McpServerDialog } from './McpServerDialog';
import { buildMcpConfig, createMcpDraft, mcpEndpoint, newMcpDraftId, type McpDraft, type McpRecord } from './mcp-config';

const INITIAL_MCP: McpRecord[] = [
  { id: 'mcp-fs', name: 'filesystem',
    config: { type: 'local', command: ['npx', '-y', '@modelcontextprotocol/server-filesystem', '/docs'] },
    tools: ['read', 'write', 'list', 'move', 'search', 'delete'] },
  { id: 'mcp-browser', name: 'integrated_browser',
    config: { type: 'remote', url: 'http://127.0.0.1:9222/mcp' }, tools: ['navigate', 'click', 'snapshot'] },
  { id: 'mcp-github', name: 'github',
    config: { type: 'remote', url: 'https://mcp.example.com/github/sse', disabled: true }, tools: [] },
];
type Editor = { id: string | null; draft: McpDraft };

export function McpSection() {
  const { t } = useT();
  const [servers, setServers] = useState(INITIAL_MCP);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const edit = (record?: McpRecord) => {
    const id = record?.id ?? null;
    setEditor(current => current?.id === id ? current : { id, draft: createMcpDraft(record) });
    setOpen(true);
  };
  const save = () => {
    if (!editor) return;
    const config = buildMcpConfig(editor.draft);
    const record: McpRecord = { id: editor.id ?? `mcp-${newMcpDraftId()}`, name: editor.draft.name.trim(), config, tools: [] };
    setServers(list => editor.id ? list.map(item => item.id === editor.id ? record : item) : [...list, record]);
    setEditor(null); setOpen(false); setExpanded(null);
  };
  return <SettingsSection icon={Plug} title={t('ai.mcp.title')} showHeading={false}
    extra={<Button actionId="mcp.add-open" emphasis="secondary" density="compact" leading={<Plus size={13} />}
      label={t('ai.mcp.add')} onActivate={() => edit()} />}>
    <div data-mcp-list>
      {servers.map(server => <div className="sk-mcp-row" key={server.id} data-mcp={server.id} data-mcp-server-name={server.name}>
        <Plug size={18} />
        <div className="sk-mcp-id">
          <div>
            <strong>{server.name}</strong>
            <Tag tone={server.config.type === 'local' ? 'neutral' : 'info'}>{t(`ai.mcp.${server.config.type}`)}</Tag>
            {server.tools.length > 0 && <Button actionId={`mcp.${server.id}.expand`} emphasis="inline" density="compact"
              label={`${server.tools.length} ${t('ai.mcp.exampleTools')}`}
              onActivate={() => setExpanded(expanded === server.id ? null : server.id)} />}
          </div>
          <code className="sk-mono" title={mcpEndpoint(server.config)}>{mcpEndpoint(server.config)}</code>
        </div>
        <div className="sk-mcp-actions">
          <Button actionId={`mcp.${server.id}.test`} emphasis="quiet" density="compact" label={t('ai.mcp.test')}
            availability={{ kind: 'disabled', reason: t('ai.mcp.runtimeRequired') }} />
          <IconButton actionId={`mcp.${server.id}.edit`} iconId="edit" iconSize={14}
            emphasis="quiet" label={`${t('common.edit')} ${server.name}`} onActivate={() => edit(server)} />
          <Switch checked={!server.config.disabled} aria-label={`${server.name} ${t('ai.mcp.enabled')}`}
            onCheckedChange={enabled => setServers(list => list.map(item => item.id === server.id
              ? { ...item, config: { ...item.config, disabled: !enabled } } : item))} />
          <IconButton actionId={`mcp.${server.id}.delete`} iconId="delete" iconSize={14}
            emphasis="quiet" label={`${t('common.delete')} ${server.name}`}
            onActivate={() => {
              setServers(list => list.filter(item => item.id !== server.id));
              if (editor?.id === server.id) { setEditor(null); setOpen(false); }
            }} />
        </div>
        {expanded === server.id && server.tools.length > 0 && <div className="sk-mcp-tools">
          {server.tools.map(tool => <Tag key={tool} tone="neutral">{tool}</Tag>)}
        </div>}
      </div>)}
    </div>
    {editor && <McpServerDialog key={editor.id ?? 'new'} open={open} editing={editor.id !== null}
      draft={editor.draft} otherNames={servers.filter(item => item.id !== editor.id).map(item => item.name)}
      onChange={draft => setEditor({ ...editor, draft })} onDismiss={() => setOpen(false)}
      onCancel={() => { setEditor(null); setOpen(false); }} onSave={save} />}
  </SettingsSection>;
}
