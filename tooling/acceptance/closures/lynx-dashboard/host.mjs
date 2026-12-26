// Harness host bridge for the peers.dashboard Lynx-Web bundle.
//
// Mirrors the production Desktop host contract in
// apps/desktop/src/applet/lynx-host-element.ts:
//   <lynx-view>.onNativeModulesCall(methodName, data, moduleName)
// where the applet SDK calls NativeModules.bridge.invoke({ method, params }).
// The harness implements only the capabilities the dashboard uses:
// network.request (the D15 gateway transport, with the delegated bearer
// injected by the host), lifecycle.reportReady, ui.showToast and the
// events.subscribe long-poll. It is a test host, not a production surface.
const PROTOCOL = 'peers-touch.applet.bridge';
const APPLET_ID = 'peers.dashboard';
const SESSION_ID = 'lynx-harness-smoke';

const config = await (await fetch('/harness-config.json')).json();
window.__HARNESS_CONFIG__ = {
  stationBaseUrl: config.stationBaseUrl,
  dataMode: config.dataMode,
  hasDelegatedToken: Boolean(config.delegatedToken),
};

const diagnostics = {
  startedAt: new Date().toISOString(),
  config: window.__HARNESS_CONFIG__,
  bridgeCalls: [],
  networkCalls: [],
  toasts: [],
  runtimeErrors: [],
  mountState: 'booting',
  ready: false,
};
window.__LYNX_HARNESS__ = diagnostics;

window.addEventListener('error', (event) => {
  diagnostics.runtimeErrors.push(`error: ${event.message}`);
});
window.addEventListener('unhandledrejection', (event) => {
  diagnostics.runtimeErrors.push(`rejection: ${String(event.reason?.message ?? event.reason)}`);
});

function setBadge(text) {
  const badge = document.getElementById('harness-badge');
  if (badge) badge.textContent = text;
}

function bridgeEnvelope(requestId, ok, extra = {}) {
  return {
    protocol: PROTOCOL,
    appletId: APPLET_ID,
    sessionId: SESSION_ID,
    requestId: String(requestId),
    kind: 'response',
    ok,
    ...extra,
  };
}

function redact(value) {
  if (typeof value !== 'string') return value;
  return value.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '<jwt-redacted>');
}

async function handleNetworkRequest(params, requestId) {
  const method = String(params.method || 'GET').toUpperCase();
  const target = new URL(String(params.path || ''), config.stationBaseUrl);
  if (params.query && typeof params.query === 'object') {
    for (const [key, value] of Object.entries(params.query)) {
      if (value === undefined || value === null) continue;
      target.searchParams.set(key, String(value));
    }
  }
  const headers = { ...(params.headers && typeof params.headers === 'object' ? params.headers : {}) };
  // The host owns the credential: the applet never sees the delegated token.
  // In blocked-grant mode no header is sent so the live Station verdict is the
  // canonical "missing bearer token" 401 rather than a plane-mismatch token.
  if (config.delegatedToken) headers.Authorization = `Bearer ${config.delegatedToken}`;

  let body;
  if (params.body !== undefined && method !== 'GET') {
    body = typeof params.body === 'string' ? params.body : JSON.stringify(params.body);
    if (!headers['Content-Type'] && !headers['content-type']) headers['Content-Type'] = 'application/json';
  }

  const started = Date.now();
  let status = 0;
  let responseBody = null;
  let fetchError = null;
  try {
    const response = await fetch(target.toString(), { method, headers, body });
    status = response.status;
    const text = await response.text();
    try {
      responseBody = text ? JSON.parse(text) : null;
    } catch {
      responseBody = text.slice(0, 2000);
    }
  } catch (error) {
    fetchError = String(error?.message ?? error);
  }
  const elapsedMs = Date.now() - started;

  diagnostics.networkCalls.push({
    at: new Date().toISOString(),
    method,
    path: target.pathname + target.search,
    status: status || null,
    elapsedMs,
    code: responseBody && typeof responseBody === 'object' ? responseBody.code : undefined,
    allowed: responseBody && typeof responseBody === 'object' ? responseBody.allowed : undefined,
    reason: responseBody && typeof responseBody === 'object' ? responseBody.reason : undefined,
    fetchError,
  });

  if (fetchError) {
    return bridgeEnvelope(requestId, false, {
      error: { code: 'CAPABILITY_FAILED', message: `network.request failed: ${redact(fetchError)}` },
    });
  }
  return bridgeEnvelope(requestId, true, {
    result: {
      status,
      headers: {},
      body: responseBody,
    },
  });
}

function identityFromToken(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const payload = token.split('.')[1];
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return {
      subject: json.ptid ?? json.sub ?? '',
      role: json.rol ?? json.role,
      scopes: json.scp ?? json.scopes ?? [],
      pluginId: json.pid ?? json.pluginId,
      expiresAt: json.exp,
    };
  } catch {
    return null;
  }
}

async function handleInvoke(data) {
  const requestId = data?.requestId ?? `harness-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const method = typeof data?.method === 'string' ? data.method : '';
  const params = data?.params && typeof data.params === 'object' ? data.params : {};
  diagnostics.bridgeCalls.push({ at: Date.now(), method });

  switch (method) {
    case 'network.request':
      return handleNetworkRequest(params, requestId);
    case 'lifecycle.reportReady':
      diagnostics.ready = true;
      return bridgeEnvelope(requestId, true, { result: { ready: true, state: 'active' } });
    case 'ui.showToast':
      diagnostics.toasts.push(String(params.message ?? ''));
      return bridgeEnvelope(requestId, true, { result: { shown: true } });
    case 'app.getContext':
      return bridgeEnvelope(requestId, true, {
        result: { appletId: APPLET_ID, sessionId: SESSION_ID, platform: 'web', runtime: 'lynx-web' },
      });
    case 'identity.get':
      return bridgeEnvelope(requestId, true, { result: identityFromToken(config.delegatedToken) });
    case 'events.subscribe':
      // The SDK long-polls this with no topic; the harness has no host events.
      // Returning null makes the SDK back off and retry, matching an idle host.
      return bridgeEnvelope(requestId, true, { result: null });
    default:
      return bridgeEnvelope(requestId, false, {
        error: { code: 'CAPABILITY_NOT_FOUND', message: `harness bridge does not implement ${method}` },
      });
  }
}

// Collect visible text across open shadow roots for assertions.
window.__collectHarnessText = function collectText(root = document, out = []) {
  for (const node of root.querySelectorAll?.('*') ?? []) {
    if (node.shadowRoot) collectText(node.shadowRoot, out);
  }
  const text = root.textContent ?? '';
  if (text) out.push(text);
  return out.join('\n');
};

try {
  await customElements.whenDefined('lynx-view');
  const stage = document.getElementById('stage');
  const view = document.createElement('lynx-view');
  view.style.width = '100%';
  view.style.height = '100%';
  view.style.display = 'block';
  view.globalProps = {
    appletId: APPLET_ID,
    sessionId: SESSION_ID,
    protocol: PROTOCOL,
  };
  view.onNativeModulesCall = (name, data, moduleName) => {
    diagnostics.bridgeCalls.push({ at: Date.now(), raw: `${moduleName}/${name}` });
    if (moduleName === 'bridge' && name === 'invoke') return handleInvoke(data);
    return bridgeEnvelope(data?.requestId ?? 'unknown', false, {
      error: { code: 'CAPABILITY_NOT_FOUND', message: `unknown NativeModule ${moduleName}.${name}` },
    });
  };
  stage.appendChild(view);
  diagnostics.mountState = 'view-appended';
  setBadge('lynx-dashboard harness · loading bundle');
  // Assign url after the handler is installed so early calls are not missed.
  view.url = config.bundleUrl;
  diagnostics.mountState = 'bundle-assigned';
  window.__LYNX_VIEW__ = view;
  setTimeout(() => setBadge('lynx-dashboard harness · mounted'), 1500);
} catch (error) {
  diagnostics.mountState = 'failed';
  diagnostics.runtimeErrors.push(`mount: ${String(error?.stack ?? error)}`);
  setBadge('lynx-dashboard harness · mount failed');
}
