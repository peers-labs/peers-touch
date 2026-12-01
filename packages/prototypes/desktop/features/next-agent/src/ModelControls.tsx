import { Brain } from 'lucide-react';
import { Button, Field, Select, TextField } from '@peers-touch/ui';
import { findModel, modelKey, models, modelSelection, requestProblem, type ModelRequest, type ModelSelection } from './capabilities';
import { SettingsRow, SettingsSection } from '../../../../shared/ui-system/settings/SettingsPrimitives';
import type { Workspace } from './useWorkspace';

export function ModelPicker({ value, onChange, inherited }: {
  value?: ModelSelection; onChange: (value?: ModelSelection) => void; inherited?: ModelSelection;
}) {
  return <Select label={inherited ? '本任务模型' : '账户默认模型'} appearance={inherited ? 'ghost' : 'field'} density={inherited ? 'compact' : 'comfortable'} value={value ? modelKey(value) : 'inherit'}
    options={[...(inherited ? [{ value: 'inherit', label: `账户默认 · ${findModel(inherited)?.name ?? '已不可用'}` }] : []),
      ...models.map(m => ({ value: modelKey(m), label: `${m.providerName} / ${m.name}`,
        availability: m.readiness === 'ready' ? undefined : { kind: 'disabled' as const, reason: m.problem ?? '暂不可用' } }))]}
    onValueChange={key => onChange(key === 'inherit' ? undefined : modelSelection(String(key)))}/>;
}

export function RequestFields({ selection, request, onRequest, onSelection }: {
  selection: ModelSelection; request: ModelRequest; onRequest: (value: ModelRequest) => void;
  onSelection: (value: ModelSelection) => void;
}) {
  const model = findModel(selection);
  const problem = requestProblem(request, model);
  return <div className="na-library-editor">
    <Field label="推理方式"><Select label="推理方式" value={selection.variant ?? '标准'}
      options={(model?.variants ?? ['标准']).map(value => ({ value, label: value }))}
      onValueChange={variant => onSelection({ ...selection, variant: String(variant) })}/></Field>
    <div className="na-library-fields">
      <Field label="最大输出（tokens）"><TextField aria-label="最大输出 tokens" inputMode="numeric" value={String(request.maxOutputTokens)}
        onValueChange={value => onRequest({ ...request, maxOutputTokens: value === '' ? 0 : Number(value) })}/></Field>
      <Field label="随机程度（留空为模型默认）"><TextField aria-label="随机程度" inputMode="decimal" value={request.temperature === undefined ? '' : String(request.temperature)}
        disabled={model?.temperature === false} placeholder={model?.temperature === false ? '这个模型不支持调整' : '0–2'}
        onValueChange={value => onRequest({ ...request, temperature: value === '' ? undefined : Number(value) })}/></Field>
      <Field label="采样范围（留空为模型默认）"><TextField aria-label="采样范围" inputMode="decimal" value={request.topP === undefined ? '' : String(request.topP)}
        onValueChange={value => onRequest({ ...request, topP: value === '' ? undefined : Number(value) })}/></Field>
    </div>
    {problem && <p className="na-muted" role="status">{problem}</p>}
    <p className="na-muted">上下文 {model?.context.toLocaleString()} · 最大输出 {model?.output.toLocaleString()}。保存后用于下一轮，当前轮保留原参数。</p>
  </div>;
}

export function ModelSettings({ w }: { w: Workspace }) {
  const draft = w.state.modelDraft;
  const setDraft = (modelDraft?: { selection: ModelSelection; request: ModelRequest }) => w.setState(s => ({ ...s, modelDraft }));
  const selection = draft?.selection ?? w.state.defaultModel;
  const request = draft?.request ?? w.state.defaultRequest;
  const error = requestProblem(request, findModel(selection));
  const change = (selected: ModelSelection) => {
    const model = findModel(selected);
    setDraft({ selection: selected, request: { ...request, maxOutputTokens: Math.min(request.maxOutputTokens, model?.output ?? 8192),
      temperature: model?.temperature ? request.temperature : undefined } });
  };
  return <>
    <SettingsSection icon={Brain} title="模型" subtitle="新任务使用默认模型，也可在输入框中单独选择。">
      <SettingsRow label="默认模型">
        <ModelPicker value={w.state.defaultModel} onChange={selected => {
          if (!selected) return;
          const model = findModel(selected);
          w.setState(s => ({ ...s, defaultModel: selected, defaultModelRevision: s.defaultModelRevision + 1, modelDraft: undefined,
            defaultRequest: { ...s.defaultRequest, maxOutputTokens: Math.min(s.defaultRequest.maxOutputTokens, model?.output ?? 8192),
              temperature: model?.temperature ? s.defaultRequest.temperature : undefined } }));
          w.notify('默认模型已保存，下一轮采用。');
        }}/>
      </SettingsRow>
    </SettingsSection>
    <details className="na-profile-advanced"><summary>高级 · 推理与生成参数</summary>
      <div className="na-library-editor">
        <RequestFields selection={selection} request={request} onSelection={change}
          onRequest={request => setDraft({ selection, request })}/>
      <div className="na-actions"><Button actionId="model.default-save" label="保存账户默认" emphasis="primary"
        availability={error ? { kind: 'disabled', reason: error } : undefined} onActivate={() => {
          w.setState(s => ({ ...s, defaultModel: { ...selection }, defaultRequest: { ...request }, defaultModelRevision: s.defaultModelRevision + 1 }));
          setDraft(undefined); w.notify('账户默认已保存。继承的任务下一轮采用，覆盖任务与当前轮保持原快照。');
        }}/>
        {draft && <Button actionId="model.default-cancel" label="放弃本次修改" emphasis="quiet" onActivate={() => setDraft(undefined)}/>}</div>
      </div>
    </details>
  </>;
}
