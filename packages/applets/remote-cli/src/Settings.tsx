import { useState, useEffect, useCallback } from 'react';
import {
  Flex,
  Button,
  Select,
  NumberField,
  Form,
  FormField,
  Dialog,
  Empty,
  Popconfirm,
  Tag,
  Text,
  PasswordField,
  TextField,
  TextArea,
  useFormController,
  useFormValue,
  type FormController,
} from '@peers-touch/ui';
import { Plus, Trash2, Plug, Server } from 'lucide-react';
import { api } from './api';
import { notifyError, notifySuccess } from './feedback';
import type { Connection } from './types';

interface ConnectionFormValues {
  name: string;
  host: string;
  port: number | null;
  username: string;
  auth_type: string;
  secret: string;
  key_path: string;
}

const AUTH_OPTIONS: { value: string; label: string }[] = [
  { value: 'password', label: 'Password' },
  { value: 'key', label: 'Private Key (inline)' },
  { value: 'key_file', label: 'Private Key File' },
  { value: 'agent', label: 'SSH Agent' },
];

const defaults: ConnectionFormValues = {
  name: '',
  host: '',
  port: 22,
  username: '',
  auth_type: 'password',
  secret: '',
  key_path: '',
};

export function RemoteCLISettings() {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const controller: FormController<ConnectionFormValues> = useFormController<ConnectionFormValues>(defaults);

  const loadConnections = useCallback(async () => {
    try {
      const data = await api.appletAction<{ connections: Connection[] }>('list-connections');
      setConnections(data.connections || []);
    } catch {
      // Applet may not be active yet
    }
  }, []);

  useEffect(() => {
    loadConnections();
  }, [loadConnections]);

  const handleSave = useCallback(
    async (values: ConnectionFormValues) => {
      const action = editingId ? 'update-connection' : 'add-connection';
      const params: Record<string, unknown> = {
        name: values.name,
        host: values.host,
        port: values.port || 22,
        username: values.username,
        auth_type: values.auth_type,
        key_path: values.key_path || '',
        secret: values.secret || '',
      };
      if (editingId) {
        params.id = editingId;
      }
      try {
        await api.appletAction(action, params);
        notifySuccess(editingId ? 'Connection updated' : 'Connection added');
        setModalOpen(false);
        setEditingId(null);
        controller.reset(defaults);
        loadConnections();
      } catch (e: any) {
        notifyError(e.message);
      }
    },
    [editingId, controller, loadConnections],
  );

  const handleDelete = useCallback(
    async (id: string) => {
      try {
        await api.appletAction('remove-connection', { id });
        notifySuccess('Connection removed');
        loadConnections();
      } catch (e: any) {
        notifyError(e.message);
      }
    },
    [loadConnections],
  );

  const handleTest = useCallback(async (id: string) => {
    setTesting(id);
    try {
      const result = await api.appletAction<{ ok: boolean; error?: string }>('test-connection', { id });
      if (result.ok) {
        notifySuccess('Connection successful');
      } else {
        notifyError(`Connection failed: ${result.error}`);
      }
    } catch (e: any) {
      notifyError(e.message);
    } finally {
      setTesting(null);
    }
  }, []);

  const openEdit = useCallback(
    (conn: Connection) => {
      setEditingId(conn.id);
      controller.reset({
        name: conn.name,
        host: conn.host,
        port: conn.port,
        username: conn.username,
        auth_type: conn.auth_type,
        key_path: conn.key_path || '',
        secret: '',
      });
      setModalOpen(true);
    },
    [controller],
  );

  const openAdd = useCallback(() => {
    setEditingId(null);
    controller.reset(defaults);
    setModalOpen(true);
  }, [controller]);

  const authType = useFormValue(controller, 'auth_type') as string | undefined;

  return (
    <Flex gap={16}>
      <Flex direction="row" justify="space-between" align="center">
        <Text strong>SSH Connections</Text>
        <Button
          actionId="remote-cli.settings.add"
          density="compact"
          leading={<Plus size={14} />}
          onActivate={openAdd}
        >
          Add Connection
        </Button>
      </Flex>

      {connections.length === 0 ? (
        <Empty description="No connections configured" />
      ) : (
        <Flex gap={8}>
          {connections.map((conn) => (
            <Flex
              key={conn.id}
              direction="row"
              align="center"
              gap={10}
              style={{
                padding: '10px 14px',
                background: 'var(--pt-subtle)',
                borderRadius: 'var(--pt-radius-md)',
              }}
            >
              <Server size={16} color="var(--pt-secondary)" />
              <Flex style={{ flex: 1, minWidth: 0 }}>
                <span style={{ fontWeight: 500, fontSize: 13 }}>{conn.name}</span>
                <Text tone="muted" style={{ fontSize: 11 }}>
                  {conn.username}@{conn.host}:{conn.port}
                </Text>
              </Flex>
              <Tag style={{ fontSize: 11 }}>{conn.auth_type}</Tag>
              <Button
                actionId={`remote-cli.settings.test-${conn.id}`}
                emphasis="quiet"
                density="compact"
                leading={<Plug size={13} />}
                execution={testing === conn.id ? 'pending' : 'idle'}
                onActivate={() => void handleTest(conn.id)}
              >
                Test
              </Button>
              <Button
                actionId={`remote-cli.settings.edit-${conn.id}`}
                emphasis="quiet"
                density="compact"
                onActivate={() => openEdit(conn)}
              >
                Edit
              </Button>
              <Popconfirm
                actionId={`remote-cli.settings.delete-${conn.id}`}
                title="Remove this connection?"
                confirmLabel="Remove"
                cancelLabel="Cancel"
                onConfirm={() => handleDelete(conn.id)}
              >
                <Button
                  actionId={`remote-cli.settings.delete-button-${conn.id}`}
                  emphasis="quiet"
                  tone="danger"
                  density="compact"
                  leading={<Trash2 size={13} />}
                  aria-label={`Remove ${conn.name}`}
                />
              </Popconfirm>
            </Flex>
          ))}
        </Flex>
      )}

      <Dialog
        open={modalOpen}
        title={editingId ? 'Edit Connection' : 'Add Connection'}
        width={520}
        onDismiss={() => {
          setModalOpen(false);
          setEditingId(null);
        }}
        footer={
          <>
            <Button
              actionId="remote-cli.settings.cancel"
              emphasis="secondary"
              onActivate={() => {
                setModalOpen(false);
                setEditingId(null);
              }}
            >
              Cancel
            </Button>
            <Button
              actionId="remote-cli.settings.save"
              emphasis="primary"
              onActivate={() => void controller.validate().then(handleSave).catch(() => undefined)}
            >
              Save
            </Button>
          </>
        }
      >
        <Form controller={controller}>
          <FormField name="name" label="Name">
            <TextField placeholder="My Server" />
          </FormField>
          <Flex direction="row" gap={12}>
            <FormField
              name="host"
              label="Host"
              rules={[{ required: true, message: 'Host is required' }]}
              style={{ flex: 1, minWidth: 0 }}
            >
              <TextField placeholder="192.168.1.100" />
            </FormField>
            <FormField name="port" label="Port" style={{ width: 100 }}>
              <NumberField min={1} max={65535} placeholder="22" />
            </FormField>
          </Flex>
          <FormField name="username" label="Username" rules={[{ required: true, message: 'Username is required' }]}>
            <TextField placeholder="root" />
          </FormField>
          <FormField name="auth_type" label="Auth Type">
            <Select options={AUTH_OPTIONS} />
          </FormField>
          {(authType === 'password' || authType === 'key') && (
            <FormField
              name="secret"
              label={authType === 'password' ? 'Password' : 'Private Key'}
            >
              {authType === 'password' ? (
                <PasswordField placeholder={editingId ? '(unchanged)' : 'Enter password'} />
              ) : (
                <TextArea
                  rows={4}
                  placeholder={'-----BEGIN OPENSSH PRIVATE KEY-----\n...'}
                />
              )}
            </FormField>
          )}
          {authType === 'key_file' && (
            <>
              <FormField name="key_path" label="Key File Path" rules={[{ required: true, message: 'Key path is required' }]}>
                <TextField placeholder="~/.ssh/id_rsa" />
              </FormField>
              <FormField name="secret" label="Passphrase (optional)">
                <PasswordField placeholder="Key passphrase" />
              </FormField>
            </>
          )}
        </Form>
      </Dialog>
    </Flex>
  );
}
