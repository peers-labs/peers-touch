// HTML presentation of canonical Agent diagrams. SVG styling and geometry
// remain owned by the repository architecture renderer.
import { renderDiagram } from '../../../tooling/scripts/architecture/diagram-render.mjs';

const escape = (value) => String(value)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

const style = `
:root{color-scheme:light;--ink:#172522;--muted:#60716b;--line:#dce4df;--accent:#28734b;--paper:#f6f8f4;--space-xs:8px;--space-sm:16px;--space-md:24px;--space-lg:48px}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.7 system-ui,"PingFang SC","Microsoft YaHei",sans-serif}
main{max-width:1488px;margin:auto;padding:var(--space-lg) var(--space-md)}
a{color:var(--accent);text-underline-offset:4px}p{max-width:94ch}h1{font-size:clamp(26px,3vw,38px);line-height:1.3;letter-spacing:-.03em;margin:var(--space-xs) 0 var(--space-sm)}h2{font-size:24px;line-height:1.4;margin:0 0 var(--space-xs)}
.status{font-size:13px;color:var(--muted);margin:0}.intro{color:var(--muted);margin:0 0 var(--space-md)}nav{display:flex;flex-wrap:wrap;gap:var(--space-sm);padding:var(--space-sm) 0;border-bottom:1px solid var(--line);margin-bottom:var(--space-lg)}
section{scroll-margin-top:var(--space-md);margin-bottom:var(--space-lg)}figure{margin:var(--space-md) 0;border:1px solid #303b36;border-radius:12px;overflow:hidden;background:#111418}
.toolbar{display:flex;align-items:center;justify-content:space-between;gap:var(--space-sm);padding:var(--space-xs) var(--space-sm);background:#1a211e;color:#c3cec8;font-size:13px;border-bottom:1px solid #344139}
.controls{display:flex;gap:var(--space-xs);align-items:center;flex-wrap:wrap}button{font:inherit;cursor:pointer;border:1px solid #405147;border-radius:5px;background:#222c26;color:#eef5f0;min-height:32px;padding:4px 10px}button:hover{background:#34453a}button:focus-visible,a:focus-visible,.canvas:focus-visible{outline:3px solid #75d99b;outline-offset:3px}button:disabled{opacity:.4;cursor:default}.scale{min-width:42px;text-align:right}
.canvas{overflow:auto;overscroll-behavior-x:contain}.canvas svg{display:block;width:100%;height:auto}.canvas[data-zoomed] svg{min-width:0}
.notes{display:grid;grid-template-columns:1fr 1fr;gap:var(--space-sm) var(--space-lg);padding:0;list-style:none}.notes li{padding-top:var(--space-sm);border-top:1px solid var(--line);font-size:14px;color:var(--muted)}
figure:fullscreen{border-radius:0;display:flex;flex-direction:column}.canvas:fullscreen{background:#111418}figure:fullscreen .canvas{flex:1;display:grid;align-items:center}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;vertical-align:top;padding:12px 16px;border-bottom:1px solid var(--line)}th{color:var(--muted);font-weight:600}code{font-family:ui-monospace,monospace;font-size:.9em;background:#e9eee8;padding:2px 4px;border-radius:3px}.table-scroll{overflow:auto}footer{padding-top:var(--space-md);border-top:1px solid var(--line);font-size:13px;color:var(--muted)}
html[data-embed] body{background:#111418}html[data-embed] main{padding:0;max-width:none}html[data-embed] .reader-head,html[data-embed] .notes,html[data-embed] footer,html[data-embed] .toolbar{display:none}html[data-embed] figure{margin:0;border:0;border-radius:0}html[data-embed] .canvas svg{min-width:0}html[data-embed] section{margin:0}
@media(max-width:700px){main{padding:var(--space-md) var(--space-sm)}.notes{grid-template-columns:1fr}.toolbar{align-items:flex-start}.toolbar>span{max-width:18ch}.controls{gap:4px}button{padding:4px 8px}section{margin-bottom:32px}.canvas svg{min-width:960px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
@media print{.toolbar,nav{display:none}main{padding:0}figure{break-inside:avoid}.canvas svg{min-width:0}.notes{grid-template-columns:1fr}}
`;

const controller = `
if(new URLSearchParams(location.search).get('embed')==='1')document.documentElement.dataset.embed='';
document.querySelectorAll('figure[data-diagram]').forEach(figure=>{
 const canvas=figure.querySelector('.canvas'),svg=canvas.querySelector('svg'),width=svg.viewBox.baseVal.width;
 const controls=figure.querySelector('.controls'),output=controls.querySelector('output');
 let zoom=null;
 const render=()=>{if(zoom===null){delete canvas.dataset.zoomed;svg.style.width='100%';output.textContent='Fit'}else{canvas.dataset.zoomed='';svg.style.width=(width*zoom)+'px';output.textContent=Math.round(zoom*100)+'%'}controls.querySelector('[data-action="minus"]').disabled=zoom!==null&&zoom<=.5;controls.querySelector('[data-action="plus"]').disabled=zoom!==null&&zoom>=2};
 controls.addEventListener('click',async e=>{const button=e.target.closest('button');if(!button)return;const action=button.dataset.action;if(action==='fit')zoom=null;if(action==='actual')zoom=1;if(action==='plus')zoom=Math.min(2,(zoom??Math.max(.5,canvas.clientWidth/width))+.25);if(action==='minus')zoom=Math.max(.5,(zoom??Math.max(.5,canvas.clientWidth/width))-.25);if(action==='fullscreen'){try{if(document.fullscreenElement)await document.exitFullscreen();else await figure.requestFullscreen()}catch{output.textContent='Fullscreen unavailable'}return}render()});
 render();
});
`;

function diagramFigure(candidate, spec) {
  const zh = candidate.locale === 'zh';
  return `<figure data-diagram="${escape(spec.id)}">
<div class="toolbar"><span>${escape(spec.edgeMeaning ?? (zh ? '每行标出唯一职责 Owner' : 'One responsibility owner per row'))}</span>
<div class="controls" aria-label="${zh ? '架构图显示控制' : 'Diagram controls'}">
<button data-action="fit">${zh ? '适配' : 'Fit'}</button><button data-action="actual">100%</button>
<button data-action="minus" aria-label="${zh ? '缩小' : 'Zoom out'}">−</button>
<output class="scale" aria-live="polite">Fit</output>
<button data-action="plus" aria-label="${zh ? '放大' : 'Zoom in'}">+</button>
<button data-action="fullscreen">${zh ? '全屏' : 'Fullscreen'}</button>
</div></div><div class="canvas" tabindex="0" role="region" aria-label="${escape(spec.title)}">${renderDiagram(spec)}</div>
</figure>`;
}

function notes(candidate) {
  return `<ul class="notes">${candidate.notes.map(note => `<li>${escape(note)}</li>`).join('')}</ul>`;
}

function document(locale, title, content) {
  return `<!doctype html><html lang="${locale === 'zh' ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>${style}</style></head><body><main>${content}</main><script>${controller}</script></body></html>`;
}

export function renderProviderReader(candidate, spec) {
  return document(candidate.locale, spec.title,
    `<section><header class="reader-head"><p class="status">${escape(candidate.status)}</p><h1>${escape(spec.title)}</h1><p class="intro">${escape(candidate.intro)}</p></header>${diagramFigure(candidate, spec)}${notes(candidate)}</section>`);
}

export function renderProviderReview(entries) {
  const byId = new Map(entries.map(entry => [entry.spec.id, entry]));
  const view = (name, index) => {
    const entry = byId.get(`agent.provider-${name}.zh`);
    if (!entry) throw new Error(`Missing Provider review view: ${name}`);
    const {candidate, spec} = entry;
    return `<section id="${name}"><p class="status">0${index}</p><h2>${escape(spec.title)}</h2><p class="intro">${escape(candidate.intro)}</p>${diagramFigure(candidate, spec)}${notes(candidate)}</section>`;
  };
  return document('zh', 'Model Provider 与 CLI Agent · 架构设计',
    `<header><p class="status">Peers-Touch · 2026-12-07 · 设计已确认，已有源码实现，原生验收待完成</p>
<h1>配置分开，Agent 使用统一</h1><p class="intro">沿用已经统一的管理和选择入口，后续补齐真实执行能力。模型连接与 CLI Agent 分别配置；会话使用一个选择列表、一条执行时间线、一份 Hook 配置。规则、Skills 与成果继续沿既有 Owner 管理。</p></header>
<nav aria-label="设计视图"><a href="#experience">配置与使用</a><a href="#execution">执行架构</a><a href="#contracts">资源合同</a><a href="#ownership">职责归属</a><a href="#resources">资源与成果</a><a href="#hooks">统一 Hooks</a></nav>
${view('experience', 1)}
<section id="providers"><h2>常见 Provider 的配置与选择</h2><div class="table-scroll"><table><thead><tr><th>设置入口</th><th>内置目录</th><th>会话中的同一列表</th></tr></thead><tbody>
<tr><td>模型连接</td><td>OpenAI、Anthropic、Google Gemini、DeepSeek、Ark、Ollama</td><td>厂商 / 获准模型</td></tr>
<tr><td>模型连接</td><td>OpenRouter、Mistral、Groq、Together、Cohere、OpenAI-compatible</td><td>同一搜索与选择；按真实厂商协议验证</td></tr>
<tr><td>CLI Agent</td><td>Codex、Claude Code、OpenCode、TRAE、Cursor</td><td>提供方 / 获准执行配置；原生模型配置归提供方</td></tr>
</tbody></table></div><p class="intro">目录项不等于已经连接。缺凭据、未安装、未登录或无权限时展示具体原因。切换只影响下一轮，旧 Turn 与原生会话保留原绑定。</p></section>
<section id="bindings"><h2>同一资源身份，多执行器会话绑定</h2><p>CLI 配置沿用原 <code>agent_providers</code> 记录的 UUID、Owner 和 Grant。完整 CLI 只由 Runtime 按所选适配器执行，旧 <code>Generate</code> 包装、平台模型绑定和转发退出该链路。默认和会话选择沿原 Owner 转换，不能因转换扩大授权。</p><div class="table-scroll"><table><thead><tr><th>场景</th><th>Conversation 保存的内容</th><th>执行规则</th></tr></thead><tbody>
<tr><td>首次执行</td><td>当前选择、epoch、资源 manifest 和待建立绑定</td><td>准备资源后提交输入；原生 ID 按真实回执补入，预建会话能力可选</td></tr>
<tr><td>A → B → A</td><td>按执行器 record ID、目标和配置版本保存 A、B 的原生绑定</td><td>下一 Turn 准入时重新核对，以新 epoch 激活 A 的原生 ID；选择修改不影响当前运行</td></tr>
<tr><td>配置失效、恢复失败、reset</td><td>对应绑定的状态及可核对记录</td><td>只影响所选绑定；不静默新建会话，历史 Turn 与成果保留</td></tr>
<tr><td>过期或删除</td><td>Owner 管理的保留与使用依据</td><td>过期只回收非活动绑定；删除 Conversation 回收其全部绑定资源</td></tr>
</tbody></table></div><p>原生 session ID 与 binding epoch 分别表达恢复身份和事件归属。没有原生会话能力时按 Turn 身份执行，不生成假的 session ID，也不提供原生恢复。</p></section>
${view('execution', 2)}
<section id="contracts"><h2>输入资源与输出成果的合同</h2><div class="table-scroll"><table><thead><tr><th>对象</th><th>传入或传出</th><th>执行方职责</th><th>真源</th></tr></thead><tbody>
<tr><td>Model Backend</td><td><code>Describe</code>、<code>Generate</code>；模型输入与结果</td><td>一次模型调用；工具请求交回 Peers Runner</td><td>已有模型连接与 Agent 上下文</td></tr>
<tr><td>规则与完整 Skills</td><td>AGENTS.md、Profile、SKILL.md、references、scripts、assets</td><td>CLI 提供方负责原生接入，回报实际支持和交付结果</td><td>项目文件、Profile 与 Skill 版本</td></tr>
<tr><td>资料与工作区</td><td>Memory/Knowledge、附件、已有成果、获准读写根</td><td>执行器按授权读取；不覆盖项目规则或扩大权限</td><td>既有资源、文件与 Capability Owner</td></tr>
<tr><td>Artifacts</td><td>明确输出引用、真实字节、依赖与内容摘要</td><td>Runtime 读取获准内容；Artifact 服务保存版本并供查看和后续引用</td><td>既有 Artifact 内容与版本链</td></tr>
<tr><td>CLI 内部模型连接</td><td>由提供方自行配置</td><td>提供方负责 endpoint、模型、协议和账号</td><td>CLI 提供方；不绑定 Peers HTTP Provider</td></tr>
</tbody></table></div><p class="intro">模型调用失败按该次调用的策略处理；已经执行工具或写入文件的整轮任务不能自动重跑。原生恢复失败明确返回，不静默新建会话。</p></section>
${view('ownership', 3)}
${view('resources', 4)}
${view('hooks', 5)}
<section id="hook-config"><h2>一套 Agent 生命周期事件</h2><p>设置入口是 <strong>Agent → Hooks</strong>。全局规则与 Agent 选择合成有效快照，管理事件、匹配、动作、超时与失败策略。事件名、载荷和判定含义由 Agent 统一定义，适配器转换真实原生协议。</p><div class="table-scroll"><table><thead><tr><th>事件</th><th>触发时机</th><th>判定作用</th></tr></thead><tbody>
<tr><td><code>SessionStart</code></td><td>会话创建或实际恢复后、处理输入前</td><td>观察并补充会话上下文</td></tr>
<tr><td><code>UserPromptSubmit</code></td><td>每轮用户输入进入执行循环前</td><td>可拒绝本次输入；拒绝后不调用模型或工具</td></tr>
<tr><td><code>PreToolUse</code></td><td>模型提出工具请求、实际执行工具前</td><td>可拒绝调用；通过后仍须有效授权与必要审批</td></tr>
<tr><td><code>PermissionRequest</code></td><td>需要审批，提交实际审批请求前</td><td>可拒绝请求或补充上下文；审批决定归权限 Owner</td></tr>
<tr><td><code>PostToolUse</code></td><td>工具实际执行成功、取得结果后</td><td>观察并补充后续上下文；不能撤销已经执行的动作</td></tr>
<tr><td><code>PostToolUseFailure</code></td><td>工具实际执行失败、取得错误后</td><td>观察真实错误；未执行的拒绝不触发此事件</td></tr>
<tr><td><code>PreCompact</code></td><td>准备压缩上下文、压缩前</td><td>可拒绝本次压缩；上下文限制仍须满足</td></tr>
<tr><td><code>SubagentStart</code></td><td>子 Agent 创建后、处理任务前</td><td>观察并补充子 Agent 上下文</td></tr>
<tr><td><code>SubagentStop</code></td><td>子 Agent 准备结束、提交结束状态前</td><td>可阻止其正常结束，在原预算内继续</td></tr>
<tr><td><code>Stop</code></td><td>准备正常结束本轮、提交完成状态前</td><td>可阻止结束，继续原 Turn</td></tr>
<tr><td><code>SessionEnd</code></td><td>会话真正关闭时</td><td>记录关闭原因；一轮完成保留会话</td></tr>
</tbody></table></div><p>图中工具已经授权，不需要人工审批。需要审批时，在工具执行前触发 <code>PermissionRequest</code> 并等待决定。工具或审批被拒绝时，工具不执行，拒绝结果交回原循环；工具实际失败才触发 <code>PostToolUseFailure</code>。<code>Stop</code> 阻止结束后继续同一 Turn，不重复触发用户提交。</p><p>取消和 deadline 可以中断任意步骤，正常停止判定不能阻止强制终止。每个 Hook 动作只有一个执行位置；重放只读，未知副作用不自动重试。必需的同步阻断无法实现时启动前明确拒绝；成果检查与接受沿既有 Artifact 合同处理。</p></section>
<footer>现有会话列表包含获准 HTTP 与 CLI 条目；有类型的执行合同、时间线扩展、Agent Hooks、CLI 完整资源与成果接入已有源码实现。真实厂商执行、原生 Journey 与正式验收须分别提供当前源码的证据。已有 HTTP SDK、资源与文档成果路径继续复用；先前 Gemini 本地 HTTP 合同验证不等于真实 Google 账号验证。五张图与设计文档引用同一份视图源。</footer>`);
}
