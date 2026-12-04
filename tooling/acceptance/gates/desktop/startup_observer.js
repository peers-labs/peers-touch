// Passive observation before React can paint. Included only in evidence builds.
// This never changes product state, styles, focus, timers or animation scheduling.
(() => {
  window.__PT_STOP_WINDOW_OBSERVATIONS__?.();
  let active = true;
  window.__PT_STOP_WINDOW_OBSERVATIONS__ = () => { active = false; };
  const rows = window.__PT_WINDOW_OBSERVATIONS__ = [];
  const node = document.querySelector('#pt-boot-fallback');
  const ring = document.querySelector('#pt-boot-ring');
  const logo = document.querySelector('#pt-boot-logo');
  let readyFrames = 0;
  const sample = () => {
    if (!active) return;
    const veil = document.querySelector('#pt-boot-fallback');
    const auth = document.querySelector('[data-ui-surface="auth"]');
    const ready = !!document.querySelector('[data-action-id="primary-nav.settings"]');
    readyFrames = ready ? readyFrames + 1 : 0;
    const opacity = veil ? Number(getComputedStyle(veil).opacity) : 0;
    const r = ring?.getBoundingClientRect();
    const l = logo?.getBoundingClientRect();
    const a = auth?.getBoundingClientRect();
    rows.push({
      t: performance.now(), width: innerWidth, height: innerHeight,
      opacity, sameNode: veil === node,
      sameRing: document.querySelector('#pt-boot-ring') === ring,
      ringTime: ring?.getAnimations()[0]?.currentTime,
      ringCenter: r ? [r.x + r.width / 2, r.y + r.height / 2] : null,
      ringSize: ring ? [ring.offsetWidth, ring.offsetHeight] : null,
      sameLogo: document.querySelector('#pt-boot-logo') === logo,
      logoLoaded: !!logo?.complete && logo?.naturalWidth > 0,
      logoCenter: l ? [l.x + l.width / 2, l.y + l.height / 2] : null,
      logoSize: l ? [l.width, l.height] : null,
      wordmark: !!document.querySelector('#pt-boot-wordmark'),
      view: auth?.dataset.view || null,
      authVisible: !!a && a.width > 0 && a.height > 0
        && getComputedStyle(auth).visibility !== 'hidden'
        && Number(getComputedStyle(auth).opacity) > 0 && opacity < 0.99,
      ready, readyFrames,
    });
    if (rows.length < 2400) requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
})();
