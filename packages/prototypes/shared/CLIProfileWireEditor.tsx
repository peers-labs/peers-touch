import { useState } from 'react';
import {
  Accordion, Alert, Button, Dialog, Field, Flex, Form, FormField, NumberField,
  Select, TextArea, TextField, useFormController, useFormValue,
  type FeedbackChannel,
} from '@peers-touch/ui';
import { addWireProfile, defaultWireProfile, removeWireProfile, saveWireProfile, type WireGraph, type WireService } from './modelServiceWireflowState';

interface ProfileValues {
  name: string;
  backendId: string;
  model: string;
  prompt: string;
  args: string;
  environment: string;
  timeout: number;
}

export default function CLIProfileWireEditor({ item, graph, onSelect, channel }: {
  item: WireService;
  graph: WireGraph;
  onSelect: (id: string) => void;
  channel: FeedbackChannel;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(item.generation);
  const controller = useFormController<ProfileValues>({
    name: item.label,
    backendId: item.backendId || '',
    model: item.runtime?.model || '',
    prompt: item.runtime?.prompt || '',
    args: item.runtime?.args || '',
    environment: item.runtime?.environment || '',
    timeout: item.runtime?.timeout || 120,
  });
  const sourceID = (useFormValue(controller, 'backendId') as string | undefined) ?? item.backendId ?? '';
  const sources = graph.services.filter((entry) => entry.owner === item.owner && entry.kind === 'api');
  const source = sources.find((entry) => entry.id === sourceID);
  const profiles = graph.services.filter((entry) => entry.kind === 'cli' && entry.vendor === item.vendor && entry.owner === item.owner);
  const values = (): ProfileValues => ({
    name: item.label,
    backendId: item.backendId || '',
    model: item.runtime?.model || '',
    prompt: item.runtime?.prompt || '',
    args: item.runtime?.args || '',
    environment: item.runtime?.environment || '',
    timeout: item.runtime?.timeout || 120,
  });
  return <div style={{ paddingBottom: 16 }}>
    <Flex direction="row" wrap="wrap" gap={8} style={{ marginBottom: 16 }}>
      <Select aria-label="CLI 配置档案" style={{ minWidth: 200 }} value={item.id}
        onValueChange={(value) => onSelect(value as string)}
        options={profiles.map((profile) => ({ value: profile.id, label: profile.label }))} />
      <Button actionId="cli-profile.create" onActivate={() => setCreating(true)}>新建配置</Button>
      <Button actionId={`cli-profile.default.${item.id}`}
        availability={graph.profileDefaults[item.vendor] === item.id ? { kind: 'disabled', reason: '已是默认配置' } : undefined}
        onActivate={() => defaultWireProfile(item.vendor, item.id)}>
        {graph.profileDefaults[item.vendor] === item.id ? '默认配置' : '设为默认'}
      </Button>
      {item.id !== item.vendor && <Button actionId={`cli-profile.delete.${item.id}`} tone="danger"
        onActivate={() => {
          void channel.requestConfirmation({
            title: '删除配置？',
            description: '历史对话和个人默认保留；后续调用不会切换到其他配置。',
            confirmLabel: '删除',
            cancelLabel: '取消',
            tone: 'danger',
            onConfirm: () => { removeWireProfile(item.id); onSelect(item.vendor); },
          });
        }}>删除配置</Button>}
    </Flex>
    {error && <Alert tone="warning" title={error} action={<Button
      actionId="cli-profile.reload-draft"
      onActivate={() => {
        controller.reset(values());
        setRevision(item.generation);
        setError('');
      }}>放弃草稿并载入</Button>} />}
    <Form controller={controller} onCommit={(draft) => {
      if (!saveWireProfile(item.id, draft.name, draft.backendId, draft, revision)) setError('配置已变更，草稿已保留。');
      else { setRevision(revision + 1); setError(''); }
    }}>
      <FormField name="name" label="配置名称" rules={[{ required: true, message: '请填写配置名称' }]}>
        <TextField />
      </FormField>
      {item.vendor === 'codex' && <FormField name="backendId" label="模型连接"
        description="Codex 需要 OpenAI Responses；用户需同时拥有来源连接与配置档案权限。">
        <Select
          onValueChange={() => controller.setValues({ model: '' })}
          options={[
            { value: '', label: '供应商账号 / API 密钥' },
            ...sources.map((entry) => ({ value: entry.id, label: entry.label })),
          ]} />
      </FormField>}
      <FormField name="model" label="默认模型"
        rules={sourceID ? [{ required: true, message: '请选择默认模型' }] : []}>
        <Select options={(source?.models || item.models).map((entry) => ({ value: entry.id, label: entry.label }))} />
      </FormField>
      <Accordion items={[{
        id: 'advanced',
        title: '高级配置',
        keepMounted: true,
        content: <>
          <FormField name="prompt" label="全局提示词"><TextArea minimumRows={2} /></FormField>
          <FormField name="args" label="启动参数" description="每行一个参数，无需 shell 引号"><TextArea minimumRows={2} /></FormField>
          <FormField name="environment" label="环境变量" description="每行 KEY=VALUE；不可输入凭据"><TextArea minimumRows={2} /></FormField>
          <FormField name="timeout" label="超时秒数"><NumberField min={10} max={3600} /></FormField>
        </>,
      }]} />
      <Button actionId={`cli-profile.save.${item.id}`} behavior="submit" emphasis="primary"
        availability={graph.offline ? { kind: 'disabled', reason: 'Station 离线' } : undefined}>保存配置</Button>
    </Form>
    <Dialog title="新建 CLI 配置" open={creating} onDismiss={() => setCreating(false)}
      footer={<>
        <Button actionId="cli-profile.create-cancel" onActivate={() => setCreating(false)}>取消</Button>
        <Button actionId="cli-profile.create-confirm" emphasis="primary"
          availability={!name.trim() ? { kind: 'disabled', reason: '请填写配置名称' } : undefined}
          onActivate={() => {
            const id = addWireProfile(item.vendor, name.trim());
            setCreating(false);
            onSelect(id);
          }}>确定</Button>
      </>}>
      <Field label="配置名称"><TextField value={name} onChange={(event) => setName(event.target.value)} /></Field>
    </Dialog>
  </div>;
}
