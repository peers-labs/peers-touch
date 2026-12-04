import { useRef, useState } from 'react';
import { Button, Select, Text, TextArea, UIProvider } from '@peers-touch/ui';
import type { ComputerUseState } from '@peers-touch/ui-composite/computer-use';
import { ComputerUsePrototypeSurface } from './ComputerUsePrototypeSurface';
import { computerUseLabels } from './labels';

export function ComputerUsePrototypeScene() {
  const params = new URLSearchParams(window.location.search);
  const actionUnavailable = params.get('scenario') === 'action-unavailable';
  const [locale, setLocale] = useState<'zh-CN' | 'en'>(params.get('locale') === 'en' ? 'en' : 'zh-CN');
  const [theme, setTheme] = useState<'light' | 'dark'>(params.get('theme') === 'dark' ? 'dark' : 'light');
  const [state, setState] = useState<ComputerUseState>(actionUnavailable ? 'unavailable' : 'running');
  const [visible, setVisible] = useState(true);
  const [confirmed, setConfirmed] = useState(false);
  const [draft, setDraft] = useState('');
  const [longTitle, setLongTitle] = useState(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const labels = computerUseLabels[locale];
  const props = {
    labels, state, hasSession: actionUnavailable || state !== 'unavailable',
    stationConfirmed: confirmed, actionOutcomeUnknown: state === 'stop_unconfirmed',
    application: 'Text Editor',
    windowTitle: longTitle ? 'Computer-use task — A long document title with its original unsaved content preserved' : 'Draft — Text Editor',
    reason: state === 'unavailable' ? actionUnavailable ? (locale === 'en'
      ? 'Background input was refused. The task is still active; observe again or stop it.'
      : '后台输入被拒绝，任务仍在运行。可重新观察，也可停止任务。') : (locale === 'en'
      ? 'Screen recording permission is missing. Enable it in system settings, then return to your task.'
      : '尚未授予屏幕录制权限。请在系统设置中开启，再返回原任务。') : undefined,
    onPause: () => setState('pausing'),
    onResume: () => setState('ready'),
    onStop: () => {
      setState('stopped');
      setConfirmed(true);
    },
    onHide: () => setVisible(false),
    onOpen: () => {
      setVisible(true);
      requestAnimationFrame(() => controls.current?.querySelector<HTMLButtonElement>('[data-action-id="computer.pause"], [data-action-id="computer.return"]')?.focus());
    },
    onReturn: () => {
      setVisible(false);
      composer.current?.focus();
    },
  };
  return <UIProvider theme={theme} style={{ height: '100%', minWidth: 0 }}>
    <main data-computer-use-review style={{
      height: '100%', boxSizing: 'border-box', padding: 16, position: 'relative',
      display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, overflow: 'auto',
      background: 'var(--pt-canvas)',
    }}>
      <Text tone="secondary">{locale === 'en' ? 'Interaction preview · sample application, no native input' : '交互原型 · 应用为样例，不执行本机输入'}</Text>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Select label="Preview language" value={locale} onValueChange={value => setLocale(value as 'zh-CN' | 'en')}
          options={[{ value: 'zh-CN', label: '中文' }, { value: 'en', label: 'English' }]} />
        <Select label="Preview theme" value={theme} onValueChange={value => setTheme(value as 'light' | 'dark')}
          options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
        <Select label="Preview state" value={state} onValueChange={value => {
          setState(value as ComputerUseState); setConfirmed(value === 'stopped');
        }} options={Object.entries(labels.states).map(([value, label]) => ({ value, label }))} />
        <Button actionId="preview.long-title" label={locale === 'en' ? 'Long title' : '长标题'} density="compact"
          onActivate={() => setLongTitle(value => !value)} />
        <Button actionId="preview.missing-ack"
          label={locale === 'en' ? 'Cancellation response missing' : '取消回执缺失'} density="compact"
          onActivate={() => { setState('stopped'); setConfirmed(false); }} />
        {state === 'pausing' && <Button actionId="preview.atomic-return" density="compact"
          label={locale === 'en' ? 'Current action returned' : '当前动作已返回'} onActivate={() => setState('paused')} />}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, minWidth: 0 }}>
        <section aria-label="Original task" style={{ flex: '1 1 260px', minWidth: 0, maxWidth: 540 }}>
          <Text strong>{locale === 'en' ? 'Original task' : '原任务'}</Text>
          <ComputerUsePrototypeSurface {...props} presentation="task" />
          <TextArea ref={composer} aria-label={locale === 'en' ? 'Task draft' : '任务草稿'}
            value={draft} onChange={event => setDraft(event.target.value)}
            placeholder={locale === 'en' ? 'Your draft stays here while using the controls' : '操作控制窗时，草稿始终保留在这里'} />
        </section>
        <div ref={controls} style={{ flex: '0 1 360px', minWidth: 0, visibility: visible ? 'visible' : 'hidden' }}
          aria-hidden={!visible} inert={!visible}>
          <ComputerUsePrototypeSurface {...props} />
        </div>
      </div>
    </main>
  </UIProvider>;
}
