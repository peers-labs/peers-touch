import { useState, useEffect, useCallback } from 'react';
import {
  Dialog,
  Form,
  FormField,
  TextField,
  NumberField,
  PasswordField,
  Select,
  Switch,
  Alert,
  Button,
  Text,
  Flex,
  useFormController,
  useFormValue,
  type FormController,
} from '@peers-touch/ui';
import { KeyRound, Server, User, Lock } from 'lucide-react';
import { api } from './api';
import type { Connection } from './types';

export interface ConnectDialogProps {
  open: boolean;
  onClose: () => void;
  onConnect: (connId: string, passphrase?: string) => Promise<void>;
  onSave: (conn: Partial<Connection> & { secret?: string }) => Promise<Connection>;
  connection?: Connection | null;
  mode: 'connect' | 'edit' | 'add';
}

interface SSHKeyFile {
  path: string;
  name: string;
  has_pub: boolean;
  size: string;
}

interface ConnectionFormValues {
  name: string;
  host: string;
  port: number | null;
  username: string;
  auth_type: Connection['auth_type'];
  key_path: string;
  password: string;
  passphrase: string;
  connect_now: boolean;
}

const authTypeOptions: { value: Connection['auth_type']; label: string }[] = [
  { value: 'key_file', label: 'Private Key File' },
  { value: 'password', label: 'Password' },
  { value: 'agent', label: 'SSH Agent' },
];

const defaults: ConnectionFormValues = {
  name: '',
  host: '',
  port: 22,
  username: '',
  auth_type: 'key_file',
  key_path: '',
  password: '',
  passphrase: '',
  connect_now: true,
};

export function ConnectDialog({ open, onClose, onConnect, onSave, connection, mode }: ConnectDialogProps) {
  const controller: FormController<ConnectionFormValues> = useFormController<ConnectionFormValues>(defaults);
  const [loading, setLoading] = useState(false);
  const [needsPassphrase, setNeedsPassphrase] = useState(false);
  const [error, setError] = useState('');
  const [sshKeys, setSSHKeys] = useState<SSHKeyFile[]>([]);

  const authType = useFormValue(controller, 'auth_type') as string | undefined;
  const isEditing = mode === 'edit' || mode === 'add';

  const loadSSHKeys = useCallback(async () => {
    try {
      const data = await api.appletAction<{ keys: SSHKeyFile[] }>('list-ssh-keys');
      setSSHKeys(data.keys || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError('');
    setNeedsPassphrase(false);
    loadSSHKeys();
    if (connection && mode !== 'add') {
      controller.reset({
        ...defaults,
        name: connection.name,
        host: connection.host,
        port: connection.port || 22,
        username: connection.username,
        auth_type: connection.auth_type || 'key_file',
        key_path: connection.key_path || '',
      });
    } else {
      controller.reset(defaults);
    }
  }, [open, connection, mode, controller, loadSSHKeys]);

  const handleSubmit = async () => {
    let values: ConnectionFormValues;
    try {
      values = await controller.validate();
    } catch (e: any) {
      const message = e?.errors ? Object.values(e.errors as Record<string, string>)[0] : 'Invalid form';
      setError(message || 'Invalid form');
      return;
    }

    setLoading(true);
    setError('');
    try {
      if (mode === 'connect' && connection) {
        const isKeyAuth = connection.auth_type === 'key_file' || connection.auth_type === 'key';
        await onConnect(connection.id, isKeyAuth ? values.passphrase : undefined);
      } else {
        const connData: Partial<Connection> & { secret?: string } = {
          name: values.name || `${values.username}@${values.host}`,
          host: values.host,
          port: values.port || 22,
          username: values.username,
          auth_type: values.auth_type,
          key_path: values.key_path,
          secret: values.password,
        };
        if (mode === 'edit' && connection) {
          connData.id = connection.id;
        }
        const saved = await onSave(connData);

        if (mode === 'add' && values.connect_now) {
          const isKeyAuth = values.auth_type === 'key_file' || values.auth_type === 'key';
          await onConnect(saved.id, isKeyAuth ? values.passphrase : undefined);
        }
      }

      onClose();
    } catch (e: any) {
      const msg = e?.message || 'Failed';
      if (msg.includes('passphrase') || msg.includes('encrypted') || msg.includes('incorrect')) {
        setNeedsPassphrase(true);
        setError('This key requires a passphrase. Please enter it below.');
      } else {
        setError(String(msg));
      }
    } finally {
      setLoading(false);
    }
  };

  const title = mode === 'connect' ? 'Connect to Server' : mode === 'edit' ? 'Edit Connection' : 'New Connection';
  const okText = mode === 'connect' ? 'Connect' : mode === 'add' ? 'Save & Connect' : 'Save';

  const keyOptions = sshKeys.map((k) => ({
    value: k.path,
    label: `${k.name} · ${k.size}${k.has_pub ? ' · .pub' : ''}`,
  }));

  const passphraseVisible =
    (mode === 'connect' &&
      connection &&
      (connection.auth_type === 'key_file' || connection.auth_type === 'key')) ||
    (isEditing && (authType === 'key_file' || authType === 'key')) ||
    needsPassphrase;

  return (
    <Dialog
      open={open}
      title={
        <Flex direction="row" align="center" gap={8}>
          <Server size={18} style={{ color: 'var(--pt-primary)' }} />
          <span>{title}</span>
        </Flex>
      }
      width={520}
      onDismiss={onClose}
      footer={
        <>
          <Button actionId="connect-dialog.cancel" emphasis="secondary" onActivate={onClose}>
            Cancel
          </Button>
          <Button
            actionId="connect-dialog.submit"
            emphasis="primary"
            execution={loading ? 'pending' : 'idle'}
            onActivate={() => void handleSubmit()}
          >
            {okText}
          </Button>
        </>
      }
    >
      {error && (
        <Alert
          tone={needsPassphrase ? 'warning' : 'danger'}
          description={error}
          onDismiss={() => setError('')}
          style={{ marginBottom: 16 }}
        />
      )}

      <Form controller={controller}>
        {isEditing && (
          <>
            <FormField name="name" label="Display Name">
              <TextField leading={<Server size={14} />} placeholder="e.g. Production Server" />
            </FormField>

            <Flex direction="row" gap={12}>
              <FormField
                name="host"
                label="Host"
                rules={[{ required: true, message: 'Host is required' }]}
                style={{ flex: 3, minWidth: 0 }}
              >
                <TextField leading={<Server size={14} />} placeholder="hostname or IP" />
              </FormField>
              <FormField name="port" label="Port" style={{ flex: 1, minWidth: 0 }}>
                <NumberField min={1} max={65535} />
              </FormField>
            </Flex>

            <FormField
              name="username"
              label="Username"
              rules={[{ required: true, message: 'Username is required' }]}
            >
              <TextField leading={<User size={14} />} placeholder="ssh user" />
            </FormField>

            <Text strong style={{ fontSize: 13 }}>Authentication</Text>

            <FormField name="auth_type" label="Authentication method">
              <Select options={authTypeOptions} />
            </FormField>

            {authType === 'key_file' && (
              <FormField name="key_path" label="Private Key">
                <Select
                  searchable
                  clearable
                  placeholder="Select a key from ~/.ssh/ or type a custom path"
                  emptyLabel="No keys found in ~/.ssh/"
                  options={keyOptions}
                  createValue={(query) => query}
                />
              </FormField>
            )}

            {authType === 'password' && (
              <FormField name="password" label="Password">
                <PasswordField leading={<Lock size={14} />} placeholder="SSH password" />
              </FormField>
            )}

            {authType === 'agent' && (
              <Alert
                tone="info"
                description="Uses the running SSH agent (SSH_AUTH_SOCK) for authentication."
              />
            )}
          </>
        )}

        {passphraseVisible && (
          <>
            <Text strong tone="secondary" style={{ fontSize: 12 }}>
              Key Passphrase (if encrypted)
            </Text>
            <FormField
              name="passphrase"
              description="Not stored — you'll be asked each time the key requires it."
            >
              <PasswordField
                leading={<KeyRound size={14} />}
                placeholder="Passphrase for private key (leave empty if none)"
              />
            </FormField>
          </>
        )}

        {mode === 'connect' && connection && (
          <Text tone="secondary" style={{ fontSize: 13 }}>
            Connecting to <strong>{connection.username}@{connection.host}:{connection.port}</strong>
            {connection.auth_type === 'key_file' && connection.key_path && (
              <span> using key <code style={{ fontSize: 12 }}>{connection.key_path}</code></span>
            )}
          </Text>
        )}

        {mode === 'add' && (
          <FormField name="connect_now" valueKind="checked">
            <Switch checkedLabel="Connect now" uncheckedLabel="Save only" />
          </FormField>
        )}
      </Form>
    </Dialog>
  );
}
