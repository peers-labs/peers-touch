#!/usr/bin/env node
// provision-desktop-identity.mjs — Complete the unauthenticated access-gate
// login for a running `make desktop` Tauri instance so the account session is
// persisted and the messaging runtime creates the local device identity on the
// next webview bootstrap.
//
// This only drives the public access gate (access_start / access_submit_login),
// which is reachable from the local HTTP gateway without a window session.
// Device-key creation itself happens inside the desktop app; after login the
// caller should restart/activate the desktop (or wait for its bootstrap) and
// verify via the tauri log / station actor_devices.
//
// Usage:
//   node provision-desktop-identity.mjs --account bob@p.t --password 1 \
//     [--gateway http://127.0.0.1:5130] [--json]
//
// Environment: PT_DESKTOP_APP_GATEWAY_PORT / PT_GATEWAY_URL are honored.

export const DEFAULT_GATEWAY_PORT = 5130

export function resolveGatewayUrl({ gateway, port, env = process.env } = {}) {
  if (gateway) return gateway.replace(/\/+$/, '')
  if (env.PT_GATEWAY_URL) return env.PT_GATEWAY_URL.replace(/\/+$/, '')
  const resolvedPort = port || env.PT_DESKTOP_APP_GATEWAY_PORT || DEFAULT_GATEWAY_PORT
  return `http://127.0.0.1:${resolvedPort}`
}

// Pick the password login gate from an access_start decision. Throws when the
// station requires a different/unsupported gate.
export function selectLoginGate(decision) {
  const gates = decision?.gates ?? []
  const gate = gates.find((g) => g.gateId === 'auth.login')
    ?? gates.find((g) => String(g.state ?? '').endsWith('ACTION_REQUIRED'))
  if (!gate) throw new Error('access decision did not expose an auth.login gate')
  return gate
}

// The gateway serializes gateType as a proto enum name but access_submit_login
// expects the numeric wire value. ACCESS_GATE_TYPE_AUTH_LOGIN is 2 (verified
// against the running desktop gateway).
const GATE_TYPE_NUMERIC = {
  ACCESS_GATE_TYPE_UNSPECIFIED: 0,
  ACCESS_GATE_TYPE_AUTH_LOGIN: 2,
  ACCESS_GATE_TYPE_AUTH_OAUTH: 3,
}

export function normalizeGateType(gateType) {
  if (typeof gateType === 'number' && Number.isInteger(gateType)) return gateType
  if (typeof gateType === 'string') {
    const trimmed = gateType.trim()
    if (/^\d+$/.test(trimmed)) return Number(trimmed)
    if (GATE_TYPE_NUMERIC[trimmed] !== undefined) return GATE_TYPE_NUMERIC[trimmed]
  }
  return 2
}

export function buildLoginSubmission({ attemptId, gate, account, password, submissionId }) {
  return {
    attempt_id: attemptId,
    gate_id: gate.gateId,
    gate_type: normalizeGateType(gate.gateType),
    action_id: gate.actionId || 'auth.password',
    schema_revision: gate.schemaRevision ?? 0,
    schema_digest: gate.schemaDigest ?? '',
    submission_id: submissionId,
    account,
    password,
  }
}

async function postJson(base, command, input, fetchImpl) {
  const res = await fetchImpl(`${base}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cmd: command, args: { input } }),
  })
  const body = await res.json()
  if (!res.ok || body.ok === false) {
    const message = body?.error?.message || `gateway ${command} failed (${res.status})`
    const err = new Error(message)
    err.code = body?.error?.code
    throw err
  }
  return body.data
}

export async function loginDesktopIdentity({
  account,
  password,
  gateway,
  port,
  env = process.env,
  fetchImpl = fetch,
  randomUuid = () => crypto.randomUUID(),
}) {
  if (!account || !password) throw new Error('account and password are required')
  const base = resolveGatewayUrl({ gateway, port, env })
  const start = await postJson(base, 'access_start', {}, fetchImpl)
  const decision = start?.decision ?? start
  if (!decision?.attemptId) throw new Error('access_start returned no attemptId')
  const gate = selectLoginGate(decision)
  const submission = buildLoginSubmission({
    attemptId: decision.attemptId,
    gate,
    account,
    password,
    submissionId: randomUuid(),
  })
  const submitted = await postJson(base, 'access_submit_login', submission, fetchImpl)
  const status = submitted?.decision?.status ?? submitted?.status
  const authenticated = status === 'authenticated' || submitted?.ok === true || submitted?.status === 'authenticated'
  if (!authenticated) {
    throw new Error(`login did not authenticate (status=${status ?? 'unknown'})`)
  }
  return { gateway: base, account, status, attemptId: decision.attemptId }
}

function parseArgs(argv) {
  const args = { env: process.env }
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--account') args.account = argv[++i]
    else if (token === '--password') args.password = argv[++i]
    else if (token === '--gateway') args.gateway = argv[++i]
    else if (token === '--port') args.port = argv[++i]
    else if (token === '--json') args.json = true
    else if (token === '--help' || token === '-h') args.help = true
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv)
  if (args.help) {
    process.stdout.write('Usage: provision-desktop-identity.mjs --account EMAIL --password PWD [--gateway URL] [--json]\n')
    return
  }
  const result = await loginDesktopIdentity(args)
  if (args.json) {
    process.stdout.write(`${JSON.stringify(result)}\n`)
  } else {
    process.stdout.write(`[OK] desktop gateway login authenticated: ${result.account} @ ${result.gateway}\n`)
    process.stdout.write('[NEXT] restart/activate the desktop so the messaging runtime creates the device identity.\n')
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    process.stderr.write(`[ERROR] ${err.message}\n`)
    process.exit(1)
  })
}
