import { useRef, useState } from 'react';
import { Button, Paragraph, Select, Text, TextArea, UIProvider } from '@peers-touch/ui';
import type { ComputerUseState } from '@peers-touch/ui-composite/computer-use';
import { ComputerUsePrototypeSurface } from './ComputerUsePrototypeSurface';
import { computerUseLabels } from './labels';

export function ComputerUsePrototypeScene() {
  const params = new URLSearchParams(window.location.search);
  const actionUnavailable = params.get('scenario') === 'action-unavailable';
  const bottomEdge = params.get('edge') === 'bottom';
  const [locale, setLocale] = useState<'zh-CN' | 'en'>(params.get('locale') === 'en' ? 'en' : 'zh-CN');
  const [theme, setTheme] = useState<'light' | 'dark'>(params.get('theme') === 'dark' ? 'dark' : 'light');
  const [state, setState] = useState<ComputerUseState>(actionUnavailable ? 'unavailable' : 'running');
  const [visible, setVisible] = useState(true);
  const [confirmed, setConfirmed] = useState(false);
  const [draft, setDraft] = useState('');
  const [longTitle, setLongTitle] = useState(false);
  const [moved, setMoved] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [targetVisible, setTargetVisible] = useState(true);
  const [application, setApplication] = useState('TextEdit');
  const [settled, setSettled] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const labels = computerUseLabels[locale];
  const props = {
    labels, state, hasSession: actionUnavailable || state !== 'unavailable',
    stationConfirmed: confirmed, actionOutcomeUnknown: state === 'stop_unconfirmed',
    taskSettled: settled, expanded, onExpandedChange: setExpanded,
    application,
    canOpen: Boolean(application) && !settled,
    menuAbove: bottomEdge,
    windowTitle: longTitle ? 'Computer-use task — A long document title with its original unsaved content preserved' : 'Draft',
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
    onHide: () => { setExpanded(false); setVisible(false); },
    onOpen: () => {
      setExpanded(false);
      setVisible(true);
      requestAnimationFrame(() => controls.current?.querySelector<HTMLButtonElement>('[data-action-id="computer.expand"]')?.focus());
    },
    onReturn: () => {
      setExpanded(false);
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
          setState(value as ComputerUseState); setConfirmed(value === 'stopped'); setSettled(false);
        }} options={Object.entries(labels.states).map(([value, label]) => ({ value, label }))} />
        <Button actionId="preview.long-title" label={locale === 'en' ? 'Long title' : '长标题'} density="compact"
          onActivate={() => setLongTitle(value => !value)} />
        <Button actionId="preview.missing-ack"
          label={locale === 'en' ? 'Cancellation response missing' : '取消回执缺失'} density="compact"
          onActivate={() => { setState('stopped'); setConfirmed(false); }} />
        {state === 'pausing' && <Button actionId="preview.atomic-return" density="compact"
          label={locale === 'en' ? 'Current action returned' : '当前动作已返回'} onActivate={() => setState('paused')} />}
        <Button actionId="preview.move" label={locale === 'en' ? 'Move window' : '移动窗口'} density="compact"
          onActivate={() => setMoved(value => !value)} />
        <Button actionId="preview.resize" label={locale === 'en' ? 'Resize window' : '缩放窗口'} density="compact"
          onActivate={() => setNarrow(value => !value)} />
        <Button actionId="preview.target" label={locale === 'en' ? 'Switch application' : '切换应用'} density="compact"
          onActivate={() => { setExpanded(false); setApplication(value => value === 'TextEdit' ? 'Notes' : 'TextEdit'); }} />
        <Button actionId="preview.minimize" label={locale === 'en' ? 'Hide / restore target' : '隐藏／恢复目标'} density="compact"
          onActivate={() => { setExpanded(false); setTargetVisible(value => !value); }} />
        <Button actionId="preview.settle" label={locale === 'en' ? 'Task finished' : '任务结束'} density="compact"
          onActivate={() => { setExpanded(false); setSettled(true); setState('stopped'); }} />
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, minWidth: 0, flex: 1 }}>
        <section aria-label="Original task" style={{ flex: '1 1 220px', minWidth: 0, maxWidth: 320 }}>
          <Text strong>{locale === 'en' ? 'Original task' : '原任务'}</Text>
          <ComputerUsePrototypeSurface {...props} presentation="task" visible={!settled} />
          <TextArea ref={composer} aria-label={locale === 'en' ? 'Task draft' : '任务草稿'}
            value={draft} onChange={event => setDraft(event.target.value)}
            placeholder={locale === 'en' ? 'Your draft stays here while using the controls' : '操作控制窗时，草稿始终保留在这里'} />
        </section>
        <div aria-label="Application workspace" style={{
          flex: '2 1 400px', minWidth: 0, minHeight: bottomEdge ? 760 : 440, padding: '56px 12px 12px',
          boxSizing: 'border-box', background: 'var(--pt-surface)', borderRadius: 'var(--pt-radius-lg)',
        }}>
          <section data-target-window aria-label={application} style={{
            position: 'relative', width: narrow ? 'min(340px, 100%)' : '100%',
            marginTop: (bottomEdge ? 320 : 0) + (moved ? 56 : 0), marginLeft: moved ? 12 : 0,
            maxWidth: moved ? 'calc(100% - 12px)' : '100%',
            visibility: targetVisible ? 'visible' : 'hidden',
            background: 'var(--pt-raised)', borderRadius: 'var(--pt-radius-lg)',
            boxShadow: 'var(--pt-shadow-float)',
          }} inert={!targetVisible}>
            <div ref={controls} data-target-wrapper style={{
              position: 'absolute', left: 0, top: -40,
              visibility: visible && targetVisible ? 'visible' : 'hidden',
            }} aria-hidden={!visible || !targetVisible} inert={!visible || !targetVisible}>
              <ComputerUsePrototypeSurface {...props} visible={visible && targetVisible} />
            </div>
            <div style={{ height: 40, display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px' }}>
              <span aria-label="Window controls" style={{ display: 'flex', gap: 8 }}>
                {['#ff6058', '#ffbd2e', '#28c840'].map(color =>
                  <span key={color} style={{ width: 10, height: 10, borderRadius: '50%', background: color }} />)}
              </span>
              <Text tone="secondary" truncate>{application} · {props.windowTitle}</Text>
            </div>
            <div style={{ padding: 16, minHeight: 250 }}>
              <Text strong>{locale === 'en' ? 'A quiet place to write' : '工作备忘'}</Text>
              <Paragraph tone="secondary">{locale === 'en'
                ? 'Your application stays in place. Computer Use controls belong to this window.'
                : '应用内容保留在原窗口，Computer Use 控制入口始终跟随这个窗口。'}</Paragraph>
              <TextArea aria-label="Application document" defaultValue={locale === 'en'
                ? 'Review the draft and keep the original notes.\n\nThe controls above move with this application.'
                : '整理今天的工作，保留原有笔记。\n\n左上方的控制按钮跟随当前应用。'} />
            </div>
          </section>
        </div>
      </div>
    </main>
  </UIProvider>;
}
