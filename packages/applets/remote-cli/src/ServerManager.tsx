import { useState, useEffect, useCallback, type JSX } from 'react';
import {
  Drawer,
  Flex,
  Button,
  Tag,
  Popconfirm,
  Empty,
  Tooltip,
  Text,
} from '@peers-touch/ui';
import {
  Plus,
  Trash2,
  Edit3,
  Download,
  Server,
  KeyRound,
  Lock,
  Shield,
  Plug,
} from 'lucide-react';
import { api } from './api';
import { notifyError, notifyInfo, notifySuccess } from './feedback';
import type { Connection } from './types';

interface SSHConfigHost {
  alias: string;
  hostname: string;
  user?: string;
  port?: number;
  identity_file?: string;
}

export interface ServerManagerProps {
  open: boolean;
  onClose: () => void;
  connections: Connection[];
  onRefresh: () => void;
  onEdit: (conn: Connection) => void;
  onAdd: () => void;
  onConnect: (conn: Connection) => void;
}

const authIcon: Record<string, JSX.Element> = {
  key_file: <KeyRound size={13} />,
  key: <KeyRound size={13} />,
  password: <Lock size={13} />,
  agent: <Shield size={13} />,
};

const authLabel: Record<string, string> = {
  key_file: 'Key File',
  key: 'Key',
  password: 'Password',
  agent: 'SSH Agent',
};

export function ServerManager({
  open,
  onClose,
  connections,
  onRefresh,
  onEdit,
  onAdd,
  onConnect,
}: ServerManagerProps) {
  const [sshHosts, setSSHHosts] = useState<SSHConfigHost[]>([]);
  const [importing, setImporting] = useState(false);

  const loadSSHConfig = useCallback(async () => {
    try {
      const data = await api.appletAction<{ hosts: SSHConfigHost[] }>('parse-ssh-config');
      setSSHHosts(data.hosts || []);
    } catch {
      // no ssh config
    }
  }, []);

  useEffect(() => {
    if (open) loadSSHConfig();
  }, [open, loadSSHConfig]);

  const handleDelete = async (id: string) => {
    try {
      await api.appletAction('remove-connection', { id });
      notifySuccess('Connection removed');
      onRefresh();
    } catch (e: any) {
      notifyError(e.message);
    }
  };

  const handleImport = async (host: SSHConfigHost) => {
    setImporting(true);
    try {
      await api.appletAction('add-connection', {
        name: host.alias,
        host: host.hostname,
        port: host.port || 22,
        username: host.user || '',
        auth_type: host.identity_file ? 'key_file' : 'agent',
        key_path: host.identity_file || '',
      });
      notifySuccess(`Imported "${host.alias}"`);
      onRefresh();
    } catch (e: any) {
      notifyError(e.message);
    } finally {
      setImporting(false);
    }
  };

  const handleImportAll = async () => {
    const existingNames = new Set(connections.map((c) => c.name));
    const toImport = sshHosts.filter((h) => !existingNames.has(h.alias));
    if (toImport.length === 0) {
      notifyInfo('All SSH config hosts are already imported');
      return;
    }
    setImporting(true);
    let count = 0;
    for (const host of toImport) {
      try {
        await api.appletAction('add-connection', {
          name: host.alias,
          host: host.hostname,
          port: host.port || 22,
          username: host.user || '',
          auth_type: host.identity_file ? 'key_file' : 'agent',
          key_path: host.identity_file || '',
        });
        count++;
      } catch {
        // skip
      }
    }
    notifySuccess(`Imported ${count} host(s)`);
    onRefresh();
    setImporting(false);
  };

  const isImported = (host: SSHConfigHost) =>
    connections.some(
      (c) => c.host === host.hostname && c.username === (host.user || '') && c.name === host.alias,
    );

  return (
    <Drawer
      title={
        <Flex direction="row" align="center" gap={8}>
          <Server size={18} style={{ color: 'var(--pt-primary)' }} />
          <span>Server Connections</span>
        </Flex>
      }
      open={open}
      onDismiss={onClose}
      width={480}
      extra={
        <Button
          actionId="server-manager.new"
          emphasis="primary"
          density="compact"
          leading={<Plus size={14} />}
          onActivate={onAdd}
        >
          New
        </Button>
      }
    >
      {/* Saved connections */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8, color: 'var(--pt-secondary)' }}>
          Saved Connections
        </div>
        {connections.length === 0 ? (
          <Empty
            description="No saved connections"
            style={{ margin: '16px 0' }}
            action={
              <Button
                actionId="server-manager.empty-add"
                emphasis="primary"
                density="compact"
                leading={<Plus size={14} />}
                onActivate={onAdd}
              >
                Add Connection
              </Button>
            }
          />
        ) : (
          <Flex gap={4}>
            {connections.map((conn) => (
              <Flex
                key={conn.id}
                direction="row"
                align="center"
                gap={8}
                style={{
                  padding: '10px 12px',
                  borderRadius: 'var(--pt-radius-md)',
                  marginBottom: 4,
                  border: '1px solid var(--pt-border)',
                  background: 'var(--pt-surface)',
                }}
              >
                <Server size={18} style={{ marginTop: 4, color: 'var(--pt-primary)', flexShrink: 0 }} />
                <Flex gap={2} style={{ flex: 1, minWidth: 0 }}>
                  <Flex direction="row" align="center" gap={6}>
                    <span style={{ fontSize: 14 }}>{conn.name}</span>
                    <Tag style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 3 }}>
                      {authIcon[conn.auth_type]}
                      {authLabel[conn.auth_type] || conn.auth_type}
                    </Tag>
                  </Flex>
                  <Text tone="secondary" style={{ fontSize: 12, fontFamily: 'monospace' }}>
                    {conn.username}@{conn.host}:{conn.port}
                    {conn.key_path && (
                      <span style={{ marginLeft: 8, opacity: 0.6 }}>{conn.key_path}</span>
                    )}
                  </Text>
                </Flex>
                <Flex direction="row" gap={2} align="center" style={{ flexShrink: 0 }}>
                  <Tooltip label="Connect">
                    <Button
                      actionId={`server-manager.connect-${conn.id}`}
                      emphasis="quiet"
                      density="compact"
                      leading={<Plug size={14} />}
                      aria-label={`Connect to ${conn.name}`}
                      onActivate={() => onConnect(conn)}
                    />
                  </Tooltip>
                  <Tooltip label="Edit">
                    <Button
                      actionId={`server-manager.edit-${conn.id}`}
                      emphasis="quiet"
                      density="compact"
                      leading={<Edit3 size={14} />}
                      aria-label={`Edit ${conn.name}`}
                      onActivate={() => onEdit(conn)}
                    />
                  </Tooltip>
                  <Popconfirm
                    actionId={`server-manager.delete-${conn.id}`}
                    title="Remove this connection?"
                    confirmLabel="Remove"
                    cancelLabel="Cancel"
                    onConfirm={() => handleDelete(conn.id)}
                  >
                    <Button
                      actionId={`server-manager.delete-button-${conn.id}`}
                      emphasis="quiet"
                      tone="danger"
                      density="compact"
                      leading={<Trash2 size={14} />}
                      aria-label={`Remove ${conn.name}`}
                    />
                  </Popconfirm>
                </Flex>
              </Flex>
            ))}
          </Flex>
        )}
      </div>

      {/* SSH Config discovery */}
      {sshHosts.length > 0 && (
        <>
          <Flex
            direction="row"
            align="center"
            justify="space-between"
            style={{ marginBottom: 8 }}
          >
            <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--pt-secondary)' }}>
              From ~/.ssh/config
            </span>
            <Button
              actionId="server-manager.import-all"
              density="compact"
              leading={<Download size={12} />}
              execution={importing ? 'pending' : 'idle'}
              onActivate={() => void handleImportAll()}
            >
              Import All
            </Button>
          </Flex>

          <Flex gap={4}>
            {sshHosts.map((host) => {
              const imported = isImported(host);
              return (
                <Flex
                  key={host.alias}
                  direction="row"
                  align="center"
                  gap={8}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 'var(--pt-radius-md)',
                    marginBottom: 4,
                    border: '1px dashed var(--pt-border)',
                    opacity: imported ? 0.5 : 1,
                  }}
                >
                  <Server size={16} style={{ marginTop: 2, opacity: 0.6, flexShrink: 0 }} />
                  <Flex gap={2} style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontSize: 13 }}>{host.alias}</span>
                    <Text tone="secondary" style={{ fontSize: 12, fontFamily: 'monospace' }}>
                      {host.user ? `${host.user}@` : ''}
                      {host.hostname}
                      {host.port && host.port !== 22 ? `:${host.port}` : ''}
                      {host.identity_file && (
                        <span style={{ marginLeft: 8, opacity: 0.5 }}>{host.identity_file}</span>
                      )}
                    </Text>
                  </Flex>
                  {imported ? (
                    <Tag tone="success">Imported</Tag>
                  ) : (
                    <Button
                      actionId={`server-manager.import-${host.alias}`}
                      density="compact"
                      leading={<Download size={12} />}
                      execution={importing ? 'pending' : 'idle'}
                      onActivate={() => void handleImport(host)}
                    >
                      Import
                    </Button>
                  )}
                </Flex>
              );
            })}
          </Flex>
        </>
      )}
    </Drawer>
  );
}
