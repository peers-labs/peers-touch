/** The pre-bundle document and its prototype render this same presentation.
 * The caller supplies the original app-icon URL; no React runtime is needed. */
export function bootSurfaceHtml(iconUrl: string): string {
  const src = iconUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `
<style id="pt-boot-style">
  #pt-boot-fallback {
    --pt-boot-canvas: #f4f5f4; --pt-boot-text: #171a1c;
    --pt-boot-border: rgba(22,26,24,0.12); --pt-boot-accent: #2f6a50;
    position: fixed; inset: 0; z-index: 99999;
    display: grid; place-items: center;
    background: var(--pt-boot-canvas); color: var(--pt-boot-text);
    font-family: Manrope, -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', 'PingFang SC', sans-serif;
  }
  #pt-boot-loading { position: absolute; inset: 0; }
  #pt-boot-logo {
    position: absolute; left: 50%; top: 50%;
    transform: translate(-50%, -50%);
    display: block; width: 96px; height: 96px; object-fit: contain;
  }
  #pt-boot-ring {
    position: absolute; left: calc(50% - 10px); top: calc(50% + 64px);
    display: block; box-sizing: border-box; width: 20px; height: 20px;
    border: 2px solid var(--pt-boot-border); border-top-color: var(--pt-boot-accent);
    border-radius: 50%; animation: pt-boot-spin 0.8s linear infinite;
  }
  #pt-boot-fallback[data-hidden] {
    opacity: 0; pointer-events: none;
    transition: opacity 160ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  #pt-boot-fallback[data-hidden] #pt-boot-ring { animation-play-state: paused; }
  @keyframes pt-boot-spin { to { transform: rotate(360deg); } }
  @media (prefers-color-scheme: dark) {
    #pt-boot-fallback {
      --pt-boot-canvas: #111315; --pt-boot-text: #e9ecea;
      --pt-boot-border: rgba(233,236,234,0.12); --pt-boot-accent: #78a58b;
    }
  }
  html[data-theme=light] #pt-boot-fallback {
    --pt-boot-canvas: #f4f5f4; --pt-boot-text: #171a1c;
    --pt-boot-border: rgba(22,26,24,0.12); --pt-boot-accent: #2f6a50;
  }
  html[data-theme=dark] #pt-boot-fallback {
    --pt-boot-canvas: #111315; --pt-boot-text: #e9ecea;
    --pt-boot-border: rgba(233,236,234,0.12); --pt-boot-accent: #78a58b;
  }
  @media (prefers-reduced-motion: reduce) {
    #pt-boot-ring { animation: none; }
    #pt-boot-fallback[data-hidden] { transition: none; }
  }
  #pt-boot-error {
    display: none; max-width: 420px; text-align: center; padding: 28px 32px;
    color: var(--pt-boot-text);
  }
  #pt-boot-error h3 { margin: 12px 0 8px; font-size: 17px; font-weight: 650; }
  #pt-boot-error p { font-size: 13px; line-height: 1.5; margin: 0 0 16px; }
  #pt-boot-error button {
    padding: 9px 22px; font-size: 13px; font-weight: 600; cursor: pointer;
    border: none; border-radius: 10px; color: #fff; background: #1a1d20;
  }
  #pt-boot-error button:hover { background: #2b2f33; }
  #pt-boot-error details { margin-top: 16px; font-size: 11px; text-align: left; }
  #pt-boot-error pre {
    padding: 8px; overflow: auto; max-height: 120px; font-size: 10px;
    white-space: pre-wrap; word-break: break-all;
  }
</style>
<div id="pt-boot-fallback" data-pt-surface-veil="covering" aria-busy="true" data-tauri-drag-region="deep">
  <div id="pt-boot-loading">
    <img id="pt-boot-logo" src="${src}" width="96" height="96" alt="Peers" draggable="false" />
    <span id="pt-boot-ring" role="status" aria-label="Loading"></span>
  </div>
  <div id="pt-boot-error" role="alert" data-tauri-drag-region="false">
    <h3>Failed to start</h3>
    <p id="pt-boot-error-msg">The application could not finish starting.</p>
    <button onclick="location.reload()">Reload</button>
    <details><summary>Diagnostics</summary><pre id="pt-boot-diag"></pre></details>
  </div>
</div>`;
}
