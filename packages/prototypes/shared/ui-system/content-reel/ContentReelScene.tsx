import { useEffect, useRef, useState } from 'react';
import { ContentReel, type ReelBlock } from './ContentReel';
import './content-reel-scene.css';

const THINK_1 =
  '我需要先打开 https://example.com 确认页面可访问，再读取主标题。先用 browser_navigate 建立会话，随后用 snapshot 读取结构化内容，必要时截图核对。';
const THINK_2 =
  '导航完成，标题是 Example Domain。接着抓取无障碍快照确认 h1 与正文，再截图留存；这些都是只读观察，不需要用户授权。';
const THINK_3 =
  '快照与截图都已返回，主标题确认为 “Example Domain”。正文说明该域名仅用于文档示例，下面给出结论。';

const SNAPSHOT_DETAIL = `- heading: Example Domain
- h1: Example Domain
- body: This domain is for use in documentation examples...
- link: Learn more (https://www.iana.org/help/example-domains)
- viewport: 1280x840`;

type Device = 'desktop' | 'mobile';
type Theme = 'light' | 'dark';

/**
 * Canonical in-shell review scene for the ContentReel primitive. Reached from
 * the Desktop shell Agent pane via `?surface=content-reel` (same precedent as
 * computer-use / event-bus). It is a mock driven review surface, not a card.
 */
export function ContentReelScene() {
  const [replayKey, setReplayKey] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [theme, setTheme] = useState<Theme>('light');
  const [device, setDevice] = useState<Device>('desktop');
  const [blocks, setBlocks] = useState<ReelBlock[]>([]);
  const [live, setLive] = useState(false);
  const [answer, setAnswer] = useState('');
  const speedRef = useRef(speed);
  const pausedRef = useRef(!playing);
  speedRef.current = speed;
  pausedRef.current = !playing;

  useEffect(() => {
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const wait = (ms: number) => new Promise<void>((resolve) => {
      const step = 60;
      let remaining = ms / speedRef.current;
      const tick = () => {
        if (cancelled) return resolve();
        if (pausedRef.current) { timers.push(setTimeout(tick, step)); return; }
        remaining -= step;
        if (remaining <= 0) resolve(); else timers.push(setTimeout(tick, step));
      };
      tick();
    });
    const patch = (id: string, p: Partial<ReelBlock>) =>
      setBlocks(prev => prev.map(b => (b.id === id ? { ...b, ...p } : b)));
    const add = (b: ReelBlock) => setBlocks(prev => [...prev, b]);

    async function run() {
      setBlocks([]); setAnswer(''); setLive(true);
      const t1 = 'think-1';
      add({ id: t1, kind: 'narration', body: '', streaming: true });
      for (let i = 1; i <= THINK_1.length; i += 3) {
        if (cancelled) return;
        patch(t1, { body: THINK_1.slice(0, i) });
        await wait(24);
      }
      patch(t1, { streaming: false }); await wait(240);

      add({ id: 'nav', kind: 'step', status: 'running', title: 'browser_navigate', meta: 'browser.observe', body: '正在打开 https://example.com …' });
      await wait(900); if (cancelled) return;
      patch('nav', { status: 'done', meta: '0.8s', body: '已导航到 https://example.com，加载完成（HTTP 200）。', detail: 'url: https://example.com\nstatus: 200' });
      await wait(300);

      const t2 = 'think-2';
      add({ id: t2, kind: 'narration', body: '', streaming: true });
      for (let i = 1; i <= THINK_2.length; i += 3) {
        if (cancelled) return;
        patch(t2, { body: THINK_2.slice(0, i) });
        await wait(22);
      }
      patch(t2, { streaming: false }); await wait(200);

      add({ id: 'snap', kind: 'step', status: 'running', title: 'browser_snapshot', meta: 'browser.observe', body: '读取无障碍快照与标题…' });
      await wait(850); if (cancelled) return;
      patch('snap', { status: 'done', meta: '0.6s', body: '快照含 1 个 h1、1 个说明段落与 1 个链接。', detail: SNAPSHOT_DETAIL });
      await wait(240);

      add({ id: 'shot', kind: 'step', status: 'running', title: 'browser_screenshot', meta: 'browser.observe', body: '截取当前视口…', defaultOpen: false });
      await wait(700); if (cancelled) return;
      patch('shot', { status: 'done', meta: '0.4s', body: '已保存截图（1280×840）。' });
      await wait(280);

      const t3 = 'think-3';
      add({ id: t3, kind: 'narration', body: '', streaming: true });
      for (let i = 1; i <= THINK_3.length; i += 3) {
        if (cancelled) return;
        patch(t3, { body: THINK_3.slice(0, i) });
        await wait(20);
      }
      patch(t3, { streaming: false });
      add({ id: 'artifact', kind: 'artifact', title: 'example.com 页面快照', meta: 'PNG · 1280×840' });
      await wait(280);
      if (cancelled) return;
      setLive(false);
      setAnswer('Example Domain');
    }
    void run();
    return () => { cancelled = true; timers.forEach(clearTimeout); };
  }, [replayKey]);

  return (
    <div className={`cr-scene cr-scene--${theme}`} data-cr-scene>
      <div className="cr-scene__bar" role="group" aria-label="ContentReel 演示控制">
        <span className="cr-scene__title">ContentReel · 思考/执行放映</span>
        <button type="button" className="cr-scene__btn cr-scene__btn--primary" onClick={() => { setReplayKey(k => k + 1); setPlaying(true); }}>↻ 重播</button>
        <button type="button" className="cr-scene__btn" onClick={() => setPlaying(v => !v)}>{playing ? '⏸ 暂停' : '▶ 继续'}</button>
        <div className="cr-scene__seg">
          {[0.5, 1, 2].map(s => (
            <button key={s} type="button" className={`cr-scene__seg-item${speed === s ? ' is-active' : ''}`} onClick={() => setSpeed(s)}>{s}×</button>
          ))}
        </div>
        <div className="cr-scene__seg">
          {(['desktop', 'mobile'] as Device[]).map(d => (
            <button key={d} type="button" className={`cr-scene__seg-item${device === d ? ' is-active' : ''}`} onClick={() => setDevice(d)}>{d === 'desktop' ? 'Desktop' : 'Mobile'}</button>
          ))}
        </div>
        <button type="button" className="cr-scene__btn" onClick={() => setTheme(t => (t === 'light' ? 'dark' : 'light'))}>{theme === 'light' ? '🌙 深色' : '☀️ 浅色'}</button>
      </div>

      <div className={`cr-scene__stage cr-scene__stage--${device}`}>
        <div className="cr-msg">
          <div className="cr-msg__head">
            <span className="cr-msg__avatar">P</span>
            <span className="cr-msg__agent">Peer</span>
            <span className="cr-msg__time">now</span>
          </div>
          <div className="cr-msg__user">Use the browser to open https://example.com and report the main heading.</div>

          <ContentReel
            blocks={blocks}
            live={live}
            theme={theme}
            title="思考与执行"
            maxHeight={device === 'mobile' ? 360 : 300}
            collapseOnDone
            summary={`${blocks.filter(b => b.kind === 'narration').length} 段思考 · ${blocks.filter(b => b.kind === 'step').length} 个工具`}
            trailing={<span>{live ? '放映中' : '已完成'}</span>}
            labels={{ headerLive: '思考与执行', headerDone: '思考与执行', narration: '思考', step: '工具', followLatest: '回到最新', newContent: '有新进展', collapse: '收起', expand: '展开' }}
          />

          {answer && <div className="cr-msg__answer">I opened example.com and captured a snapshot. The main heading is <strong>{answer}</strong>.</div>}
        </div>
      </div>
    </div>
  );
}

export default ContentReelScene;
