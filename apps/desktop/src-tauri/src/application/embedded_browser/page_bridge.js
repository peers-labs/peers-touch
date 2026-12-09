// Page-realm diagnostics are untrusted observations. No Tauri IPC is exposed
// to the hosted page. Buffers are bounded and reset for every document.
(() => {
  if (window.__ptBrowserDebug) return;
  const state = { console: [], network: [], mutations: [], picked: null, picker: false, selectionBlocked: false, highlight: null };
  // Only document-start installation can precede site window capture handlers.
  // Lazy CDP installation explicitly refuses picker activation.
  const earlyPicker = typeof __ptDocumentStart !== 'undefined' && __ptDocumentStart === true;
  const childFrame = window !== window.top;
  let framePending = earlyPicker && childFrame;
  let frameBlocked = false;
  const frames = new Set();
  const updateFrames = blocked => {
    for (const frame of frames) {
      try { frame.postMessage({ kind: 'pt-browser-picker-state', blocked }, '*'); } catch {}
    }
  };
  if (earlyPicker) {
    window.addEventListener('message', event => {
      if (childFrame) {
        if (event.source === window.top && event.data?.kind === 'pt-browser-picker-state') {
          frameBlocked = event.data.blocked === true;
          framePending = false;
        }
      } else if (event.data?.kind === 'pt-browser-frame-ready' && event.source && event.source !== window) {
        frames.add(event.source);
        event.source?.postMessage({ kind: 'pt-browser-picker-state',
          blocked: state.picker || state.selectionBlocked }, '*');
      } else if (event.data?.kind === 'pt-browser-frame-activation' && frames.has(event.source)
        && (state.picker || state.selectionBlocked)) {
        state.frameError = 'BROWSER_PICK_FRAME_UNSUPPORTED: stop picking before interacting with child frames';
        state.picker = false;
        state.selectionBlocked = true;
      }
    }, true);
    if (childFrame) window.top.postMessage({ kind: 'pt-browser-frame-ready' }, '*');
  }
  const append = (buffer, value) => {
    buffer.push(value);
    if (buffer.length > 200) buffer.splice(0, buffer.length - 200);
  };
  const text = value => {
    try { return (typeof value === 'string' ? value : JSON.stringify(value)).slice(0, 2000); }
    catch { return String(value).slice(0, 2000); }
  };
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      append(state.console, { level, text: args.map(text).join(' '), at: Date.now() });
      original(...args);
    };
  }
  window.addEventListener('error', event => append(state.console, {
    level: 'error', text: String(event.message).slice(0, 2000),
    source: event.filename, line: event.lineno, column: event.colno, at: Date.now(),
  }));
  window.addEventListener('unhandledrejection', event => append(state.console, {
    level: 'error', text: text(event.reason), at: Date.now(),
  }));
  const fetch = window.fetch;
  window.fetch = async function(input, init) {
    const started = performance.now();
    const record = { url: String(input?.url ?? input).slice(0, 2000),
      method: init?.method ?? input?.method ?? 'GET', type: 'fetch', at: Date.now() };
    try {
      const response = await fetch.apply(this, arguments);
      append(state.network, { ...record, status: response.status, duration: performance.now() - started });
      return response;
    } catch (error) {
      append(state.network, { ...record, error: text(error), duration: performance.now() - started });
      throw error;
    }
  };
  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url) {
    this.__ptRequest = { method: String(method), url: String(url).slice(0, 2000), type: 'xhr' };
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function() {
    const started = performance.now();
    const request = this.__ptRequest ?? {};
    this.addEventListener('loadend', () => append(state.network, {
      ...request, status: this.status, duration: performance.now() - started, at: Date.now(),
    }), { once: true });
    return send.apply(this, arguments);
  };
  const describe = el => {
    const rect = el.getBoundingClientRect();
    return { tag: el.tagName.toLowerCase(), id: el.id, text: (el.textContent ?? '').slice(0, 2000),
      ref: el.getAttribute('data-pt-bref'), value: 'value' in el ? el.value : null,
      checked: 'checked' in el ? el.checked : null,
      attributes: Object.fromEntries(Array.from(el.attributes).slice(0, 40).map(a => [a.name, a.value.slice(0, 2000)])),
      bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
  };
  const locate = args => {
    const selector = args.ref ? `[data-pt-bref="${args.ref}"]` : args.selector;
    if (!selector) throw new Error('BROWSER_INVALID_ARGUMENT: selector or element_ref required');
    const matches = document.querySelectorAll(selector);
    if (matches.length !== 1) throw new Error(`BROWSER_ELEMENT_AMBIGUOUS: selector matched ${matches.length} elements`);
    return matches[0];
  };
  const clearHighlight = () => { state.highlight?.remove(); state.highlight = null; };
  const highlight = el => {
    clearHighlight();
    const rect = el.getBoundingClientRect();
    const overlay = document.createElement('div');
    overlay.style.cssText = `position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #3478f6;box-sizing:border-box;left:${rect.x}px;top:${rect.y}px;width:${rect.width}px;height:${rect.height}px`;
    document.documentElement.append(overlay);
    state.highlight = overlay;
  };
  const stopPicker = () => {
    state.picker = false;
    state.selectionBlocked = false;
    updateFrames(false);
    clearHighlight();
  };
  const expireDocumentActions = () => {
    stopPicker();
    state.picked = null;
    // Do not undo side effects or revive IDs when history restores this heap.
    state.mutations.length = 0;
    frames.clear();
  };
  window.addEventListener('pagehide', expireDocumentActions, true);
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      expireDocumentActions();
      if (earlyPicker && childFrame) {
        framePending = true;
        frameBlocked = false;
        window.top.postMessage({ kind: 'pt-browser-frame-ready' }, '*');
      }
    }
  }, true);
  if (earlyPicker) {
    window.addEventListener('mouseover', event => {
      if (state.picker && event.target instanceof Element) highlight(event.target);
    }, true);
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'dblclick', 'auxclick', 'contextmenu', 'keydown', 'keyup']) {
      window.addEventListener(type, event => {
        // Until the top document answers, quarantine user input only. Inline
        // initialization (.click(), form setup) must run normally while idle.
        // Picking intercepts user activation; it does not suspend page scripts.
        const childActivation = childFrame && event.isTrusted && (framePending || frameBlocked);
        if (!state.picker && !state.selectionBlocked && !childActivation) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (childActivation) {
          window.top.postMessage({ kind: 'pt-browser-frame-activation' }, '*');
          return;
        }
        if (state.picker && type === 'click' && event.target instanceof Element) {
          state.picked = describe(event.target);
          state.picker = false;
          state.selectionBlocked = true;
          // Remains intercepted through double-click and queued activation.
          // The original leased tool releases picking by result or stop.
          clearHighlight();
        }
      }, { capture: true, passive: false });
    }
  }
  state.command = args => {
    switch (args.command) {
      case 'console': return { messages: state.console.slice(-Math.min(args.limit ?? 100, 200)) };
      case 'network': return { requests: state.network.slice(-Math.min(args.limit ?? 100, 200)),
        resources: performance.getEntriesByType('resource').slice(-Math.min(args.limit ?? 100, 200))
          .map(r => ({ url: r.name, type: r.initiatorType, duration: r.duration, size: r.transferSize })),
        scope: 'page fetch/XHR and resource timing; response bodies and full network interception are unavailable' };
      case 'locate': return describe(locate(args));
      case 'highlight':
        if (args.clear) clearHighlight(); else highlight(locate(args));
        return { highlighted: !args.clear };
      case 'mutate': {
        if (state.mutations.length >= 50) throw new Error('BROWSER_MUTATION_LIMIT: rollback previous edits first');
        if (args.operation !== 'remove' && typeof args.value !== 'string')
          throw new Error('BROWSER_INVALID_ARGUMENT: mutation value required');
        if (['attribute', 'style'].includes(args.operation) && (typeof args.name !== 'string' || !args.name))
          throw new Error('BROWSER_INVALID_ARGUMENT: mutation name required');
        let undo, el, node;
        if (args.operation !== 'inject_css') el = locate(args);
        switch (args.operation) {
          case 'text': {
            // Keep original nodes/listeners for rollback instead of serializing HTML.
            const original = Array.from(el.childNodes);
            el.textContent = args.value;
            undo = () => el.replaceChildren(...original);
            break;
          }
          case 'attribute': {
            const original = el.getAttribute(args.name);
            el.setAttribute(args.name, args.value);
            undo = () => original === null ? el.removeAttribute(args.name) : el.setAttribute(args.name, original);
            break;
          }
          case 'style': {
            const original = el.getAttribute('style');
            el.style.setProperty(args.name, args.value);
            undo = () => {
              // Reset the declaration block before removing an originally
              // absent attribute; a dirty CSSOM can otherwise recreate style="".
              el.setAttribute('style', original ?? '');
              if (original === null) el.removeAttribute('style');
            };
            break;
          }
          case 'insert': {
            if (typeof args.tag !== 'string' || !/^[a-z][a-z0-9-]*$/i.test(args.tag) || /^(script|iframe|object|embed)$/i.test(args.tag))
              throw new Error('BROWSER_INVALID_ARGUMENT: unsupported inserted tag');
            node = document.createElement(args.tag); node.textContent = args.value ?? '';
            el.append(node); undo = () => node.remove(); break;
          }
          case 'remove': {
            const parent = el.parentNode, next = el.nextSibling;
            if (!parent) throw new Error('BROWSER_INVALID_ARGUMENT: element has no parent');
            el.remove(); undo = () => parent.insertBefore(el, next?.parentNode === parent ? next : null); break;
          }
          case 'inject_css':
            node = document.createElement('style'); node.textContent = args.value;
            document.documentElement.append(node); undo = () => node.remove(); break;
          default: throw new Error('BROWSER_INVALID_ARGUMENT: unknown mutation operation');
        }
        const id = `m${Date.now()}-${state.mutations.length}`;
        state.mutations.push({ id, undo });
        return { mutation_id: id, pending_mutations: state.mutations.length };
      }
      case 'rollback': {
        const last = state.mutations.at(-1);
        if (!last || (args.mutation_id && args.mutation_id !== last.id))
          throw new Error('BROWSER_MUTATION_STALE: rollback must use the last mutation in this document');
        last.undo(); state.mutations.pop();
        return { rolled_back: last.id, pending_mutations: state.mutations.length };
      }
      case 'pick':
        if (args.action === 'start') {
          if (!earlyPicker) throw new Error('BROWSER_UNSUPPORTED_ON_BACKEND: picker requires document-start interception');
          if (childFrame || document.querySelector('iframe,frame'))
            throw new Error('BROWSER_UNSUPPORTED_ON_BACKEND: picker supports top documents without child frames');
          stopPicker(); state.picked = null; state.frameError = null;
          state.picker = true;
          updateFrames(true);
        } else if (args.action === 'stop' || args.action === 'result') {
          if (args.action === 'stop' || state.picked || state.frameError) stopPicker();
        }
        return { active: !!state.picker, picked: state.picked, error: state.frameError ?? null };
      default: throw new Error('BROWSER_INVALID_ARGUMENT: unknown debug command');
    }
  };
  Object.defineProperty(window, '__ptBrowserDebug', { value: state, configurable: false });
})();
