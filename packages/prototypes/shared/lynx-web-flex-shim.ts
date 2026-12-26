/**
 * Web-core flex layout shim for prototype applet mounts.
 *
 * @lynx-js/web-core serializes Lynx style props such as `flex: 1` into
 * Lynx-only `--flex` custom properties, but its shadow CSS does not map those
 * properties to real CSS flex. Containers therefore size to content and
 * ScrollView regions never become bounded, so long pages cannot scroll in the
 * browser. Native Lynx renders the same inline styles correctly; this shim is
 * injected only into the web-core shadow root.
 */
export const LYNX_WEB_FLEX_SHIM_CSS = `
  [style*="--flex:1"] {
    flex: 1 1 0% !important;
    min-height: 0 !important;
    min-width: 0 !important;
  }
  [style*="--flex-grow:1"] { flex-grow: 1 !important; }
  [style*="--flex-shrink:0"] { flex-shrink: 0 !important; }
  scroll-view[style*="--flex:1"] {
    height: 0 !important;
    min-height: 0 !important;
  }
  scroll-view[style*="height:100%"] { height: 100% !important; }
  /* Peers Input uses a frame <view> with a borderless x-input dock.
     x-input keeps display:contents, which breaks percentage height
     resolution for its inner field; make the host a real flex box and let the
     inner input fill the definite-height frame. */
  x-input { display: block !important; }
  x-input::part(input) { height: 100% !important; }
  x-textarea { display: block !important; }
  x-textarea::part(textarea) { height: 100% !important; }
  /* Focus ring lands on the frame view via :has (tokens: focus +
     primarySubtle, light theme). Native Lynx applies the same state through
     setNativeProps; this rule only serves the web-core shadow DOM. */
  x-view:has(x-input:focus),
  x-view:has(x-textarea:focus) {
    border-color: rgba(47, 106, 80, 0.34) !important;
    box-shadow: 0 0 0 2px rgba(26, 29, 32, 0.08) !important;
  }
`;

/**
 * Append the flex shim to a lynx-view shadow root. Safe to call repeatedly;
 * the host retries until the shadow root exists.
 */
export function installLynxWebFlexShim(view: HTMLElement): void {
  const root = view.shadowRoot;
  if (!root || root.querySelector('[data-lynx-web-flex-shim]')) return;
  const style = document.createElement('style');
  style.setAttribute('data-lynx-web-flex-shim', '');
  style.textContent = LYNX_WEB_FLEX_SHIM_CSS;
  root.appendChild(style);
}

/** Wait for the open shadow root and install the shim. */
export function installLynxWebFlexShimWhenReady(view: HTMLElement, attempts = 20): void {
  let remaining = attempts;
  const tick = () => {
    if (view.shadowRoot) {
      installLynxWebFlexShim(view);
      return;
    }
    remaining -= 1;
    if (remaining > 0) window.setTimeout(tick, 100);
  };
  tick();
}
