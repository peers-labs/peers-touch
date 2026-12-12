import { useRef, useState } from 'react';
import { Button, Flex, Paragraph, Select, Text, TextArea, UIProvider } from '@peers-touch/ui';
import type { ComputerUseState } from '@peers-touch/ui-composite/computer-use';
import { ComputerUsePrototypeSurface } from './ComputerUsePrototypeSurface';
import { computerUseLabels } from './labels';
import { samePreviewTask, useComputerUsePreviewObjects, type PreviewObject, type PreviewTaskIdentity } from './useComputerUsePreviewObjects';
import './scene.css';

interface SampleCancellationRequest extends PreviewTaskIdentity {
  objectId: string;
  requestId: string;
  occurrence: number;
  pending: boolean;
}

export function ComputerUsePrototypeScene() {
  const params = new URLSearchParams(window.location.search);
  const actionUnavailable = params.get('scenario') === 'action-unavailable';
  const permissionsScenario = params.get('scenario') === 'mac-permissions';
  const consentScenario = params.get('scenario')?.startsWith('capture-consent') || false;
  const bottomEdge = params.get('edge') === 'bottom';
  const [locale, setLocale] = useState<'zh-CN' | 'en'>(params.get('locale') === 'en' ? 'en' : 'zh-CN');
  const [theme, setTheme] = useState<'light' | 'dark'>(params.get('theme') === 'dark' ? 'dark' : 'light');
  const preview = useComputerUsePreviewObjects(params.get('scenario'));
  const { state, application, document, confirmed, frameReady, captureFailed, targetVisible } = preview.selected;
  const setState = (state: ComputerUseState) => preview.updateSelected({ state });
  const setConfirmed = (confirmed: boolean) => preview.updateSelected({ confirmed });
  const setFrameReady = (frameReady: boolean) => preview.updateSelected({ frameReady });
  const setCaptureFailed = (captureFailed: boolean) => preview.updateSelected({ captureFailed });
  const visible = preview.selected.controlsVisible;
  const setVisible = (controlsVisible: boolean) => preview.updateSelected({ controlsVisible });
  const [draft, setDraft] = useState('');
  const [mirrorOpen, setMirrorOpen] = useState(params.get('mirror') !== 'hidden');
  const [captureConsentRequired, setCaptureConsentRequired] = useState(consentScenario);
  const [captureConsentReason, setCaptureConsentReason] = useState(params.get('scenario') === 'capture-consent-refused');
  const [longTitle, setLongTitle] = useState(false);
  const [moved, setMoved] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [settled, setSettled] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [macPermissions, setMacPermissions] = useState({ accessibility: false, screenRecording: false });
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [permissionStatusKnown, setPermissionStatusKnown] = useState(false);
  const [permissionsPending, setPermissionsPending] = useState(false);
  const [permissionReadError, setPermissionReadError] = useState<string>();
  const permissionEpoch = useRef(0);
  const permissionRequestEpoch = useRef<number | null>(null);
  // These are explicit sample event ports, not native or Station receipts.
  // Retain the original intent across a missing response and explicit retry.
  // Each delivery also belongs to one invocation, independent of view selection.
  const cancellationRequests = useRef(new Map<string, SampleCancellationRequest>());
  const cancellationSequence = useRef(0);
  const requestCancellation = (objectId: string) => {
    const object = preview.objects.find(object => object.id === objectId);
    if (!object || object.confirmed) return;
    const original = cancellationRequests.current.get(objectId);
    if (original?.pending || (original && !samePreviewTask(original, object))) return;
    const request: SampleCancellationRequest = {
      sessionRef: object.sessionRef, conversationId: object.conversationId,
      turnId: object.turnId, attemptId: object.attemptId, viewGeneration: object.viewGeneration,
      objectId, requestId: original?.requestId ?? `sample-cancellation.${objectId}`,
      occurrence: ++cancellationSequence.current, pending: true,
    };
    cancellationRequests.current.set(objectId, request);
    preview.update(objectId, {
      state: 'stopped', confirmed: false, pending: true, active: false, frameReady: false,
    });
  };
  const completeCancellation = (response: SampleCancellationRequest, acknowledged: boolean, eventSeq = 0) => {
    const request = cancellationRequests.current.get(response.objectId);
    const object = preview.objects.find(object => object.id === response.objectId);
    if (!request?.pending || !object || request.requestId !== response.requestId
      || request.occurrence !== response.occurrence || !samePreviewTask(request, response)
      || !samePreviewTask(request, object)) return;
    if (acknowledged && (!Number.isSafeInteger(eventSeq) || eventSeq <= 0)) return;
    cancellationRequests.current.set(response.objectId, { ...request, pending: false });
    preview.update(response.objectId, { confirmed: acknowledged, pending: false });
  };
  const pendingCancellationRequests = [...cancellationRequests.current.values()].filter(request => request.pending);
  const requestPermissions = () => {
    if (permissionRequestEpoch.current !== null) return;
    permissionRequestEpoch.current = ++permissionEpoch.current;
    setPermissionsPending(true);
  };
  const publishPermissions = (granted: boolean) => {
    permissionEpoch.current++;
    setMacPermissions({ accessibility: granted, screenRecording: granted });
    setPermissionStatusKnown(true);
    setPermissionReadError(undefined);
  };
  const completePermissions = (granted: boolean, failed = false) => {
    const epoch = permissionRequestEpoch.current;
    if (epoch === null) return;
    permissionRequestEpoch.current = null;
    setPermissionsPending(false);
    if (epoch !== permissionEpoch.current) return;
    if (failed) setPermissionReadError(locale === 'en'
      ? 'Sample permission status read failed. Last confirmed grants are retained.'
      : '样例权限状态读取失败，保留最后确认的权限。');
    else {
      setMacPermissions({ accessibility: granted, screenRecording: granted });
      setPermissionStatusKnown(true);
      setPermissionReadError(undefined);
    }
  };
  const composer = useRef<HTMLTextAreaElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const labels = computerUseLabels[locale];
  const windowTitleFor = (object: PreviewObject) => longTitle
    ? `${object.windowTitle} — A long document title with its original unsaved content preserved`
    : object.windowTitle;
  const activeObjects = settled || permissionsScenario ? [] : preview.activeObjects
    .map(object => ({ id: object.id, application: object.application, state: object.state, windowTitle: windowTitleFor(object) }));
  const hasActiveWindow = (object: PreviewObject) => activeObjects.some(active => active.id === object.id);
  const viewObject = (id: string) => { setExpanded(false); preview.select(id); };
  const props = {
    labels, state: permissionsScenario ? 'unavailable' as const : state,
    hasSession: !permissionsScenario,
    stationConfirmed: confirmed, actionOutcomeUnknown: state === 'stop_unconfirmed',
    pending: preview.selected.pending || permissionsPending,
    taskSettled: settled, expanded, onExpandedChange: setExpanded,
    application,
    activeObjects, selectedObjectId: preview.selectedId ?? undefined, onViewObject: viewObject,
    toolName: 'computer_type_text',
    onMirror: () => { setExpanded(false); setMirrorOpen(true); setFrameReady(false); },
    canOpen: preview.selectedId !== null && !settled,
    menuAbove: bottomEdge,
    macPermissions: permissionsScenario ? macPermissions : consentScenario
      ? { accessibility: true, screenRecording: true,
        directCaptureConsent: captureConsentRequired ? 'required' as const : 'granted' as const } : undefined,
    onRequestPermissions: requestPermissions,
    captureConsentRequired,
    captureConsentReason: captureConsentReason ? labels.captureConsentUnavailable : undefined,
    onRequestCaptureConsent: () => {
      if (params.get('scenario') === 'capture-consent-refused') setCaptureConsentReason(true);
      else { setCaptureConsentRequired(false); setCaptureConsentReason(false); setFrameReady(false); }
    },
    windowTitle: windowTitleFor(preview.selected),
    reason: permissionsScenario ? permissionReadError : state === 'unavailable' ? actionUnavailable ? (locale === 'en'
      ? 'Background input was refused. The task is still active; observe again or stop it.'
      : '后台输入被拒绝，任务仍在运行。可重新观察，也可停止任务。') : (locale === 'en'
      ? 'Screen recording permission is missing. Enable it in system settings, then return to your task.'
      : '尚未授予屏幕录制权限。请在系统设置中开启，再返回原任务。') : undefined,
    onPause: () => setState('pausing'),
    onResume: () => setState('ready'),
    onStop: () => {
      requestCancellation(preview.selected.id);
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
      setMirrorOpen(false);
      composer.current?.focus();
    },
  };
  const windowProps = (object: PreviewObject) => ({
    ...props, application: object.application, state: object.state, windowTitle: windowTitleFor(object),
    stationConfirmed: object.confirmed, actionOutcomeUnknown: object.state === 'stop_unconfirmed',
    pending: object.pending,
    expanded: object.id === preview.selectedId && expanded,
    onExpandedChange: (value: boolean) => { preview.select(object.id); setExpanded(value); },
    onPause: () => preview.update(object.id, { state: 'pausing' }),
    onResume: () => preview.update(object.id, { state: 'ready' }),
    onStop: () => requestCancellation(object.id),
    onMirror: () => { viewObject(object.id); setMirrorOpen(true); },
    onHide: () => { setExpanded(false); preview.update(object.id, { controlsVisible: false }); },
    onReturn: () => {
      setExpanded(false); preview.update(object.id, { controlsVisible: false }); setMirrorOpen(false);
      composer.current?.focus();
    },
  });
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
        <Button actionId="settings.section.tools"
          label={locale === 'en' ? 'Settings / Tools' : '设置 / 工具'} density="compact"
          onActivate={() => setSettingsVisible(true)} />
        <Button actionId="preview.missing-ack"
          label={locale === 'en' ? 'Cancellation response missing' : '取消回执缺失'} density="compact"
          onActivate={() => {
            requestCancellation(preview.selected.id);
            const request = cancellationRequests.current.get(preview.selected.id);
            if (request?.pending) completeCancellation(request, false);
          }} />
        {pendingCancellationRequests.map(request => <section key={request.objectId}
          aria-label={`Sample cancellation response ${request.objectId}`}
          data-cancellation-object-id={request.objectId} data-request-id={request.requestId}
          data-occurrence={request.occurrence} data-session-ref={request.sessionRef}
          data-conversation-id={request.conversationId} data-turn-id={request.turnId}
          data-attempt-id={request.attemptId} data-view-generation={request.viewGeneration}>
          <Text tone="secondary">{locale === 'en' ? 'Sample response ports' : '样例响应事件'} · {request.objectId}</Text>
          <Button actionId="preview.cancellation-ack"
            label={locale === 'en' ? 'Sample matching cancellation response' : '样例匹配取消回执'} density="compact"
            onActivate={() => completeCancellation(request, true, 1)} />
          <Button actionId="preview.cancellation-missing"
            label={locale === 'en' ? 'Sample response missing' : '样例响应缺失'} density="compact"
            onActivate={() => completeCancellation(request, false)} />
          <Button actionId="preview.cancellation-wrong-attempt"
            label={locale === 'en' ? 'Sample foreign attempt response' : '样例其他 attempt 响应'} density="compact"
            onActivate={() => completeCancellation({ ...request, attemptId: `${request.attemptId}.foreign` }, true, 1)} />
          <Button actionId="preview.cancellation-wrong-session"
            label={locale === 'en' ? 'Sample foreign session response' : '样例其他会话响应'} density="compact"
            onActivate={() => completeCancellation({ ...request, sessionRef: `${request.sessionRef}.foreign` }, true, 1)} />
          <Button actionId="preview.cancellation-stale-occurrence"
            label={locale === 'en' ? 'Sample earlier invocation response' : '样例先前请求响应'} density="compact"
            onActivate={() => completeCancellation({ ...request, occurrence: request.occurrence - 1 }, true, 1)} />
          <Button actionId="preview.cancellation-wrong-generation"
            label={locale === 'en' ? 'Sample earlier view response' : '样例旧视图响应'} density="compact"
            onActivate={() => completeCancellation({ ...request, viewGeneration: request.viewGeneration - 1 }, true, 1)} />
          <Button actionId="preview.cancellation-zero-event"
            label={locale === 'en' ? 'Sample response without event sequence' : '样例无事件序号响应'} density="compact"
            onActivate={() => completeCancellation(request, true, 0)} />
        </section>)}
        {state === 'pausing' && <Button actionId="preview.atomic-return" density="compact"
          label={locale === 'en' ? 'Current action returned' : '当前动作已返回'} onActivate={() => setState('paused')} />}
        <Button actionId="preview.move" label={locale === 'en' ? 'Move window' : '移动窗口'} density="compact"
          onActivate={() => setMoved(value => !value)} />
        <Button actionId="preview.resize" label={locale === 'en' ? 'Resize window' : '缩放窗口'} density="compact"
          onActivate={() => setNarrow(value => !value)} />
        <Button actionId="preview.target" label={locale === 'en' ? 'Switch application' : '切换应用'} density="compact"
          onActivate={() => {
            setExpanded(false); preview.switchApplication();
          }} />
        <Button actionId="preview.minimize" label={locale === 'en' ? 'Hide / restore target' : '隐藏／恢复目标'} density="compact"
          onActivate={() => {
            setExpanded(false); preview.updateSelected({ frameReady: false, targetVisible: !targetVisible });
          }} />
        <Button actionId="preview.settle" label={locale === 'en' ? 'Task finished' : '任务结束'} density="compact"
          onActivate={() => { setExpanded(false); setSettled(true); setState('stopped'); }} />
        <Button actionId="preview.frame" label={locale === 'en' ? 'New frame' : '新画面抵达'} density="compact"
          onActivate={() => { setCaptureFailed(false); setFrameReady(true); }} />
        <Button actionId="preview.capture-failure" label={locale === 'en' ? 'Capture refused' : '捕获被拒绝'} density="compact"
          onActivate={() => setCaptureFailed(true)} />
        <Button actionId="preview.capture-consent" label={locale === 'en' ? 'Consent missing' : '直接捕获未授权'} density="compact"
          onActivate={() => { setCaptureConsentRequired(true); setCaptureConsentReason(false); }} />
        {(permissionsScenario || settingsVisible) && <Button actionId="preview.revoke-permissions" density="compact"
          label={locale === 'en' ? 'Revoke permissions' : '撤销权限'}
          onActivate={() => publishPermissions(false)} />}
        {(permissionsScenario || settingsVisible) && <Button actionId="preview.publish-grants" density="compact"
          label={locale === 'en' ? 'Sample current grant publication' : '样例当前权限发布'}
          onActivate={() => publishPermissions(true)} />}
        {(permissionsScenario || settingsVisible) && <Button actionId="preview.publish-read-error" density="compact"
          label={locale === 'en' ? 'Sample current status read fails' : '样例当前状态读取失败'}
          onActivate={() => setPermissionReadError(locale === 'en'
            ? 'Sample current status read failed. Last confirmed grants are retained.'
            : '样例当前状态读取失败，保留最后确认的权限。')} />}
        {(permissionsScenario || settingsVisible) && permissionsPending && <>
          <Button actionId="preview.permission-granted" density="compact"
            label={locale === 'en' ? 'Sample request completes: granted' : '样例请求完成：已授予'}
            onActivate={() => completePermissions(true)} />
          <Button actionId="preview.permission-missing" density="compact"
            label={locale === 'en' ? 'Sample request completes: still missing' : '样例请求完成：仍缺失'}
            onActivate={() => completePermissions(false)} />
          <Button actionId="preview.permission-read-error" density="compact"
            label={locale === 'en' ? 'Sample request read fails' : '样例请求读取失败'}
            onActivate={() => completePermissions(false, true)} />
        </>}
      </div>
      {settingsVisible && <section aria-label="Computer Use settings" data-low-fidelity="true">
        <Text strong>{labels.title}</Text>
        <Paragraph tone="secondary">{labels.permissionsPurpose}</Paragraph>
        <Button actionId="computer.settings.authorize" label={labels.authorize}
          density="compact" emphasis="primary" execution={permissionsPending ? 'pending' : 'idle'}
          onActivate={requestPermissions} />
        <Flex role="status" aria-live="polite" gap="var(--pt-space-xs)">
          <Flex data-permission-fact="accessibility">
            <Text>{labels.accessibility} · {permissionStatusKnown
              ? macPermissions.accessibility ? labels.granted : labels.missing : labels.notChecked}</Text>
          </Flex>
          <Flex data-permission-fact="screen-recording">
            <Text>{labels.screenRecording} · {permissionStatusKnown
              ? macPermissions.screenRecording ? labels.granted : labels.missing : labels.notChecked}</Text>
          </Flex>
          {!permissionStatusKnown && <Paragraph tone="muted" data-permission-diagnostic="checking">
            {locale === 'en' ? 'Checking device permissions…' : '正在检查设备权限…'}
          </Paragraph>}
          {permissionReadError && <Paragraph tone="warning" data-permission-diagnostic="error">
            {permissionReadError}
          </Paragraph>}
        </Flex>
      </section>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, minWidth: 0, flex: 1 }}>
        <section aria-label="Original task" style={{ flex: '1 1 220px', minWidth: 0, maxWidth: 320 }}>
          <Text strong>{locale === 'en' ? 'Original task' : '原任务'}</Text>
          <ComputerUsePrototypeSurface {...props} presentation="task" visible={!settled} />
          {preview.objects.filter(object => object.id !== preview.selected.id
            && (object.state === 'stopped' || object.state === 'stop_unconfirmed') && !object.confirmed)
            .map(object => <section key={object.id} aria-label={`${object.application} cancellation`}>
              <Text tone="secondary">{object.application} · {windowTitleFor(object)}</Text>
              <ComputerUsePrototypeSurface {...windowProps(object)} presentation="task"
                activeObjects={[]} selectedObjectId={undefined} onViewObject={undefined}
                canOpen={false} onMirror={undefined} visible={!settled} />
            </section>)}
          <TextArea ref={composer} aria-label={locale === 'en' ? 'Task draft' : '任务草稿'}
            value={draft} onChange={event => setDraft(event.target.value)}
            placeholder={locale === 'en' ? 'Your draft stays here while using the controls' : '操作控制窗时，草稿始终保留在这里'} />
        </section>
        <div aria-label="Application workspace" style={{
          flex: '2 1 400px', minWidth: 0, minHeight: bottomEdge ? 760 : 590,
          padding: '56px 12px 12px', position: 'relative',
          boxSizing: 'border-box', background: 'var(--pt-surface)', borderRadius: 'var(--pt-radius-lg)',
        }}>
          <div aria-label="macOS menu bar sample" style={{
            position: 'absolute', top: 0, left: 0, right: 0, height: 36,
            display: 'flex', alignItems: 'center', gap: 12, paddingInline: 12,
            background: 'var(--pt-subtle)', borderRadius: 'var(--pt-radius-lg) var(--pt-radius-lg) 0 0',
          }}>
            <Text tone="secondary">{locale === 'en' ? 'macOS menu bar · sample' : 'macOS 菜单栏 · 样例'}</Text>
            <div style={{ marginLeft: 'auto' }}>
              <ComputerUsePrototypeSurface {...props} presentation="monitor" expanded={undefined}
                onExpandedChange={undefined} visible={activeObjects.length > 0} />
            </div>
          </div>
          {preview.objects.map((object, index) => <section key={object.id}
            data-target-window data-object-id={object.id} data-active={hasActiveWindow(object)}
            aria-label={object.application} style={{
            position: 'relative', width: narrow ? 'min(340px, 100%)' : '100%',
            marginTop: (index === 0 && bottomEdge ? 320 : 0) + (moved ? 56 : 0) + (index > 0 ? 48 : 0),
            marginLeft: moved ? 12 : 0,
            maxWidth: moved ? 'calc(100% - 12px)' : '100%',
            visibility: object.targetVisible ? 'visible' : 'hidden',
            background: 'var(--pt-raised)', borderRadius: 'var(--pt-radius-lg)',
            boxShadow: 'var(--pt-shadow-float)',
          }} inert={!object.targetVisible}>
            <div ref={object.id === preview.selectedId ? controls : undefined} data-target-wrapper style={{
              position: 'absolute', left: 0, top: -36,
              visibility: object.controlsVisible && object.targetVisible && hasActiveWindow(object) ? 'visible' : 'hidden',
            }} aria-hidden={!object.controlsVisible || !object.targetVisible || !hasActiveWindow(object)}
              inert={!object.controlsVisible || !object.targetVisible || !hasActiveWindow(object)}>
              <ComputerUsePrototypeSurface {...windowProps(object)}
                visible={object.controlsVisible && object.targetVisible && hasActiveWindow(object)} />
            </div>
            <div style={{ height: 40, display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px' }}>
              <span aria-label="Window controls" style={{ display: 'flex', gap: 8 }}>
                {['#ff6058', '#ffbd2e', '#28c840'].map(color =>
                  <span key={color} style={{ width: 10, height: 10, borderRadius: '50%', background: color }} />)}
              </span>
              <Text tone="secondary" truncate>{object.application} · {windowTitleFor(object)}</Text>
            </div>
            <div style={{ padding: 16, minHeight: 250 }}>
              <Text strong>{locale === 'en' ? 'A quiet place to write' : '工作备忘'}</Text>
              <Paragraph tone="secondary">{locale === 'en'
                ? 'Your application stays in place. Computer Use controls belong to this window.'
                : '应用内容保留在原窗口，Computer Use 控制入口始终跟随这个窗口。'}</Paragraph>
              <TextArea aria-label={`${object.application} document`} value={object.document}
                onChange={event => preview.update(object.id, { document: event.target.value })} />
            </div>
          </section>)}
          <div data-mirror-window className="cua-prototype-mirror-window">
            <ComputerUsePrototypeSurface {...props} presentation="mirror"
              visible={mirrorOpen && activeObjects.length > 0 && !settled && !permissionsScenario}
              frame={{
                status: captureConsentRequired || captureFailed || !targetVisible || state === 'unavailable'
                  ? 'unavailable' : frameReady ? 'live' : 'waiting',
                reason: captureConsentRequired ? undefined : captureFailed ? (locale === 'en' ? 'Capture was refused. Return to the original task.'
                  : '捕获被拒绝，请返回原任务查看原因。')
                  : !targetVisible ? (locale === 'en' ? 'The controlled window is hidden or closed.'
                    : '受控窗口已隐藏或关闭。') : undefined,
              }}
              sampleDocument={document}
              onHide={() => { setMirrorOpen(false); setFrameReady(false); }}
              onExpandedChange={undefined} expanded={undefined} />
          </div>
        </div>
      </div>
    </main>
  </UIProvider>;
}
