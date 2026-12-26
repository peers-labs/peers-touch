import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveGatewayUrl,
  selectLoginGate,
  buildLoginSubmission,
  normalizeGateType,
  loginDesktopIdentity,
} from './provision-desktop-identity.mjs'

test('resolveGatewayUrl precedence: explicit > env url > env port > default', () => {
  assert.equal(resolveGatewayUrl({ gateway: 'http://h:1/' }), 'http://h:1')
  assert.equal(resolveGatewayUrl({ env: { PT_GATEWAY_URL: 'http://env:9/' } }), 'http://env:9')
  assert.equal(resolveGatewayUrl({ env: { PT_DESKTOP_APP_GATEWAY_PORT: '5200' } }), 'http://127.0.0.1:5200')
  assert.equal(resolveGatewayUrl({ env: {} }), 'http://127.0.0.1:5130')
})

test('selectLoginGate prefers auth.login then any action-required', () => {
  const gate = selectLoginGate({ gates: [{ gateId: 'other' }, { gateId: 'auth.login', actionId: 'pw' }] })
  assert.equal(gate.gateId, 'auth.login')
  assert.throws(() => selectLoginGate({ gates: [{ gateId: 'x', state: 'PASSED' }] }))
})

test('buildLoginSubmission carries the gate fields and credentials', () => {
  const sub = buildLoginSubmission({
    attemptId: 'a1',
    gate: { gateId: 'auth.login', gateType: 2, actionId: 'auth.password', schemaRevision: 3, schemaDigest: 'd' },
    account: 'bob@p.t',
    password: '1',
    submissionId: 's1',
  })
  assert.deepEqual(sub, {
    attempt_id: 'a1',
    gate_id: 'auth.login',
    gate_type: 2,
    action_id: 'auth.password',
    schema_revision: 3,
    schema_digest: 'd',
    submission_id: 's1',
    account: 'bob@p.t',
    password: '1',
  })
})

function mockFetch(handler) {
  const calls = []
  return async (url, init) => {
    calls.push({ url, init })
    return handler(url, init, calls)
  }
}

function jsonResponse(body, ok = true, status = 200) {
  return { ok, status, json: async () => body }
}

test('normalizeGateType maps proto enum names and numeric strings', () => {
  assert.equal(normalizeGateType('ACCESS_GATE_TYPE_AUTH_LOGIN'), 2)
  assert.equal(normalizeGateType('ACCESS_GATE_TYPE_AUTH_OAUTH'), 3)
  assert.equal(normalizeGateType('2'), 2)
  assert.equal(normalizeGateType(2), 2)
  assert.equal(normalizeGateType(undefined), 2)
})

test('loginDesktopIdentity runs start then submit and returns authenticated', async () => {
  const fetchImpl = mockFetch(async (url, init, calls) => {
    const cmd = JSON.parse(init.body).cmd
    if (cmd === 'access_start') {
      return jsonResponse({ ok: true, data: { decision: { attemptId: 'att-1', gates: [{ gateId: 'auth.login', gateType: 'ACCESS_GATE_TYPE_AUTH_LOGIN', state: 'ACCESS_GATE_STATE_ACTION_REQUIRED' }] } } })
    }
    assert.equal(cmd, 'access_submit_login')
    const payload = JSON.parse(init.body).args.input
    assert.equal(payload.account, 'bob@p.t')
    assert.equal(payload.password, '1')
    return jsonResponse({ ok: true, data: { decision: { status: 'authenticated' } } })
  })
  const result = await loginDesktopIdentity({
    account: 'bob@p.t',
    password: '1',
    gateway: 'http://127.0.0.1:5130',
    fetchImpl,
    randomUuid: () => 'uuid-1',
  })
  assert.equal(result.status, 'authenticated')
})

test('loginDesktopIdentity fails closed on gateway error', async () => {
  const fetchImpl = mockFetch(() => jsonResponse({ ok: false, error: { code: 'CONFLICT', message: 'Station identity has not been verified' } }, false, 409))
  await assert.rejects(
    () => loginDesktopIdentity({ account: 'bob@p.t', password: '1', fetchImpl }),
    /Station identity has not been verified/,
  )
})

test('loginDesktopIdentity requires credentials', async () => {
  await assert.rejects(() => loginDesktopIdentity({ account: '', password: '' }), /required/)
})
