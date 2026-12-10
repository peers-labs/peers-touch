// Only logical geometry crosses IPC. Native WebKit owns rendering and input.
let revision = Date.now() * 1000;
const nextRevision = () => ++revision;
interface Identity { sessionId: string; tabId: string }
interface Attachment extends Identity { owner: string; revision: number }
export interface NativeBounds extends Attachment {
  bounds: { x: number; y: number; width: number; height: number; scaleFactor: number; visible: boolean; occluded: boolean };
}
interface Host {
  bounds: (input: NativeBounds) => Promise<unknown>;
  detach: (input: Attachment) => Promise<unknown>;
  error: (message: string) => void;
  cleanupError?: (input: Attachment, message: string) => void;
}
const overlaps = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

export function observeNativeViewport(element: HTMLElement, identity: Identity, host: Host): () => void {
  const doc = element.ownerDocument;
  const win = doc.defaultView!;
  const owner = crypto.randomUUID();
  let disposed = false;
  let raf = 0;
  let previous = '';
  let failed = false;
  let lastIssued = 0;
  const report = (heartbeat = false) => {
    if (disposed) return;
    const rect = element.getBoundingClientRect();
    const style = win.getComputedStyle(element);
    const visible = element.isConnected && doc.visibilityState !== 'hidden'
      && style.display !== 'none' && style.visibility !== 'hidden'
      && rect.width > 1 && rect.height > 1 && rect.left >= 0 && rect.top >= 0
      && rect.right <= win.innerWidth + 1 && rect.bottom <= win.innerHeight + 1;
    const occluded = Array.from(doc.querySelectorAll<HTMLElement>(
      '.pt-modal-layer, .ant-modal-root, .ant-modal-mask, .ant-modal-wrap, .pt-overlay:not(.pt-tooltip)'))
      .some(overlay => overlay.getClientRects().length > 0
        && win.getComputedStyle(overlay).display !== 'none'
        && win.getComputedStyle(overlay).visibility !== 'hidden'
        && (overlay.classList.contains('pt-modal-layer') || overlaps(rect, overlay.getBoundingClientRect())));
    const bounds = { x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      scaleFactor: win.devicePixelRatio, visible, occluded };
    const serialized = JSON.stringify(bounds);
    if (!heartbeat && previous === serialized && !failed) return;
    previous = serialized;
    const input = { ...identity, owner, revision: nextRevision(), bounds };
    lastIssued = input.revision;
    void host.bounds(input).then(() => {
      if (input.revision === lastIssued) failed = false;
    }).catch((reason: unknown) => {
      if (disposed || input.revision !== lastIssued) return;
      failed = true;
      host.error(reason instanceof Error ? reason.message : String(reason));
    });
  };
  const schedule = () => {
    win.cancelAnimationFrame(raf);
    raf = win.requestAnimationFrame(() => report());
  };
  const resize = new ResizeObserver(schedule);
  resize.observe(element);
  // Modal/menu insertion, layout changes and in-flight transforms can all
  // occlude a native sibling even without resizing the slot.
  const mutation = new MutationObserver(schedule);
  mutation.observe(doc.body, { childList: true, subtree: true, attributes: true,
    attributeFilter: ['style', 'class', 'hidden'] });
  win.addEventListener('resize', schedule);
  doc.addEventListener('scroll', schedule, true);
  doc.addEventListener('visibilitychange', schedule);
  doc.addEventListener('transitionrun', schedule, true);
  doc.addEventListener('transitionend', schedule, true);
  const heartbeat = win.setInterval(() => report(true), 1000);
  report();
  return () => {
    disposed = true;
    resize.disconnect();
    mutation.disconnect();
    win.cancelAnimationFrame(raf);
    win.clearInterval(heartbeat);
    win.removeEventListener('resize', schedule);
    doc.removeEventListener('scroll', schedule, true);
    doc.removeEventListener('visibilitychange', schedule);
    doc.removeEventListener('transitionrun', schedule, true);
    doc.removeEventListener('transitionend', schedule, true);
    // The detach revision fences queued bounds from this mount, including a
    // late IPC completion after switching tabs or StrictMode remount.
    const detached = { ...identity, owner, revision: nextRevision() };
    void host.detach(detached).catch((reason: unknown) => {
      const message = reason instanceof Error ? reason.message : String(reason);
      // Disposal diagnostics belong to this mount, never to its replacement.
      if (host.cleanupError) host.cleanupError(detached, message);
      else console.warn('Browser viewport cleanup failed', detached, message);
    });
  };
}
