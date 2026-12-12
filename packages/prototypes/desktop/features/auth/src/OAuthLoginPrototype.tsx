import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, Segmented, UIProvider, createFeedbackChannel, northStarVariables } from '@peers-touch/ui';
import { AuthBootPreview, authTranslate } from '@peers-touch/ui-composite/auth';
import peersAppIcon from '../../../../../../apps/desktop/src/assets/peers-app-icon.png';
import { authScenarios, useAuthPrototype } from './auth/authPrototypeModel';
import { AuthPrototypeSurface } from './auth/AuthPrototypeSurface';
import './auth/authReview.css';

/** A real viewport gives the unchanged feedback/overlay primitives their window boundary. */
function AuthReviewWindow({ size, children }: { size: string; children: ReactNode }) {
  const [previewDocument, setPreviewDocument] = useState<Document | null>(null);
  useEffect(() => {
    if (!previewDocument) return;
    const styles = previewDocument.createElement('div');
    previewDocument.head.append(styles);
    const sync = () => styles.replaceChildren(...Array.from(
      document.head.querySelectorAll('style, link[rel="stylesheet"]'),
      element => element.cloneNode(true),
    ));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true, attributes: true });
    return () => { observer.disconnect(); styles.remove(); };
  }, [previewDocument]);
  return <iframe className="auth-review-window" data-size={size} data-pt-prototype-login-card
    title="登录窗口预览" srcDoc="<!doctype html><html><head><style>html,body{height:100%;margin:0}body{overflow:hidden}</style></head><body></body></html>"
    onLoad={event => setPreviewDocument(event.currentTarget.contentDocument)}>
    {previewDocument && createPortal(children, previewDocument.body)}
  </iframe>;
}

/** Mock-only driver. All product UI is owned by the shared AuthSurface. */
export function OAuthLoginPrototype({ onComplete }: { onComplete: () => void }) {
  const { driver, dispatch, intents } = useAuthPrototype();
  const [dark, setDark] = useState(new URLSearchParams(window.location.search).get('theme') === 'dark');
  const [windowSize, setWindowSize] = useState<'standard' | 'narrow' | 'small'>('standard');
  const [failure, setFailure] = useState('oauthStationError');
  const [boot, setBoot] = useState(false);
  const [feedback] = useState(createFeedbackChannel);
  const m = driver.model;
  const busy = ['opening', 'waiting', 'initializing'].includes(m.oauth.phase) || m.pending || m.view === 'registry';
  return (
    <UIProvider theme={dark ? 'dark' : 'light'} style={northStarVariables(dark ? 'dark' : 'light', { material: 'flat' })}
      className="auth-review-root">
      <div className="auth-review" data-pt-prototype-auth>
        <div className="auth-review-stage">
          <div className="auth-review-caption"><span>DESKTOP · AUTH</span><span>{windowSize === 'standard' ? '360 × 640' : windowSize === 'narrow' ? '320 × 640' : '320 × 440'}</span></div>
          <AuthReviewWindow size={windowSize}>
            <UIProvider theme={dark ? 'dark' : 'light'} feedback={feedback}
              style={northStarVariables(dark ? 'dark' : 'light', { material: 'flat' })} className="auth-review-viewport">
            {boot ? <AuthBootPreview iconUrl={peersAppIcon} theme={dark ? 'dark' : 'light'} /> : <AuthPrototypeSurface model={m} intents={{
              ...intents, onAction: action => action === 'enter-app' ? onComplete() : intents.onAction(action),
            }} t={authTranslate(m.language)} feedback={feedback} />}
            </UIProvider>
          </AuthReviewWindow>
          <p className="auth-review-stage-note">纸白表面 · 墨黑动作 · 松绿连接点</p>
        </div>
        <aside className="auth-review-tools" aria-label="原型评审工具">
          <span className="auth-review-eyebrow">登录体验 · 本轮候选</span>
          <h2>先连接，再登录。</h2>
          <p className="auth-review-description">按真实客户端能力核对层级、空间和恢复。检测只发现 Station；授权成功后再进入 PIN。服务响应由下面的工具模拟。</p>
          <div className="auth-review-tool-section">
            <h3>看一看</h3>
            <div className="auth-review-scenarios">
              <Button actionId="review.scenario.boot" density="compact" emphasis="quiet"
                aria-pressed={boot} onActivate={() => setBoot(!boot)}>启动加载</Button>
              {authScenarios.map(([scenario, label]) =>
                <Button key={scenario} actionId={`review.scenario.${scenario}`} density="compact" emphasis="quiet"
                  onActivate={() => { setBoot(false); dispatch({ type: 'scenario', scenario }); }}>{label}</Button>)}
            </div>
          </div>
          <div className="auth-review-tool-section">
            <h3>外观</h3>
            <div className="auth-review-appearance">
              <Segmented density="compact" label="明暗主题" value={dark ? 'dark' : 'light'}
                options={[{ value: 'light', label: '亮色' }, { value: 'dark', label: '暗色' }]}
                onValueChange={value => setDark(value === 'dark')} />
              <Segmented density="compact" label="窗口尺寸" value={windowSize}
                options={[{ value: 'standard', label: '标准窗口' }, { value: 'narrow', label: '窄窗口' }, { value: 'small', label: '小窗口' }]}
                onValueChange={setWindowSize} />
            </div>
          </div>
          <div className="auth-review-tool-section">
            <h3>模拟服务响应</h3>
            <p>仅用于体验设计；不会发起真实授权或保存账号。点击窗内动作后，再用这里推进。</p>
            <div className="auth-review-response-buttons">
              <Button actionId="review.next" density="compact"
                availability={!busy ? { kind: 'disabled', reason: '先在窗口内开始登录、检测或提交。' } : undefined}
                onActivate={() => dispatch({ type: 'response', response: 'next' })}>下一阶段</Button>
              <Button actionId="review.success" density="compact"
                availability={!busy ? { kind: 'disabled', reason: '当前没有等待中的服务请求。' } : undefined}
                onActivate={() => dispatch({ type: 'response', response: 'success' })}>模拟成功</Button>
              <Button actionId="review.failure" density="compact" tone="danger"
                availability={!busy ? { kind: 'disabled', reason: '当前没有等待中的服务请求。' } : undefined}
                onActivate={() => dispatch({ type: 'response', response: 'error', failure })}>模拟失败</Button>
            </div>
            <div className="auth-review-failure-types">
              {([['oauthOpeningError', '授权页打不开'], ['oauthWaitingError', '授权未完成'], ['oauthStationError', 'Station 拒绝结果']] as const)
                .map(([key, label]) => <Button key={key} actionId={`review.failure.${key}`} density="compact" emphasis="quiet"
                  aria-pressed={key === failure} onActivate={() => setFailure(key)}>{label}</Button>)}
            </div>
          </div>
          <div className="auth-review-state"><span>当前页面</span><code>{m.view}</code><span>授权阶段</span><code>{m.oauth.phase}</code></div>
        </aside>
      </div>
    </UIProvider>
  );
}
