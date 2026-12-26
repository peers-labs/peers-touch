import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  phraseEnvKey,
  resolveAccountConfig,
  decodeStub,
  actorPtIdMatches,
  provisionAccount,
  writebackRecoveryPhrase,
  resolveProfileEnvPath,
} from './provision-desktop-account.mjs'

const accounts = [
  { username: 'alice', email: 'alice@p.t', password: '1' },
  { username: 'bob', email: 'bob@p.t', password: '1' },
]

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

function gatewayMock(handler) {
  const calls = []
  const fetchImpl = async (url, init) => {
    const parsed = JSON.parse(init.body)
    calls.push(parsed)
    return handler(parsed, calls)
  }
  return { fetchImpl, calls }
}

const ALICE_PHRASE = Array(23).fill('abandon').concat('art').join(' ')
const envWithPhrase = {
  PT_TEST_ACTOR: 'alice',
  PT_TEST_RECOVERY_PHRASE_ALICE: ALICE_PHRASE,
}

test('phraseEnvKey follows upper-case actor convention', () => {
  assert.equal(phraseEnvKey('alice'), 'PT_TEST_RECOVERY_PHRASE_ALICE')
})

test('resolveAccountConfig maps actor to email and profile phrase', () => {
  const config = resolveAccountConfig({ env: envWithPhrase, accounts })
  assert.equal(config.username, 'alice')
  assert.equal(config.email, 'alice@p.t')
  assert.equal(config.password, '1')
  assert.equal(config.phrase, ALICE_PHRASE)
  assert.equal(config.phrase.split(' ').length, 24)
})

test('resolveAccountConfig returns null when no actor selected', () => {
  assert.equal(resolveAccountConfig({ env: {}, accounts }), null)
})

test('resolveAccountConfig rejects unknown actor', () => {
  assert.throws(
    () => resolveAccountConfig({ env: { PT_TEST_ACTOR: 'eve' }, accounts }),
    /not declared in actor\.yml/,
  )
})

test('generic phrase env is a fallback', () => {
  const config = resolveAccountConfig({
    env: { PT_TEST_ACTOR: 'bob', PT_TEST_RECOVERY_PHRASE: 'words' },
    accounts,
  })
  assert.equal(config.phrase, 'words')
})

test('decodeStub unwraps JSON-encoded status payload', () => {
  const decoded = decodeStub({ data: { status: JSON.stringify({ exists: true }) } })
  assert.deepEqual(decoded, { exists: true })
  assert.deepEqual(decodeStub({ data: { exists: false } }), { exists: false })
  assert.equal(decodeStub({}), null)
})

test('actorPtIdMatches matches username segment', () => {
  assert.equal(actorPtIdMatches('ptid:peers:alice:01HXXXX', 'alice'), true)
  assert.equal(actorPtIdMatches('ptid:peers:bob:01HXXXX', 'alice'), false)
  assert.equal(actorPtIdMatches(undefined, 'alice'), false)
})

test('provision skips when no actor configured', async () => {
  const { fetchImpl } = gatewayMock(() => {
    throw new Error('fetch should not be called')
  })
  const result = await provisionAccount({ env: {}, accounts, fetchImpl })
  assert.equal(result.action, 'skipped')
})

test('provision returns already_active without login when gateway session matches', async () => {
  const { fetchImpl, calls } = gatewayMock((parsed) => {
    if (parsed.cmd === 'acceptance_current_session') {
      return jsonResponse({
        ok: true,
        data: { status: JSON.stringify({ actor_ptid: 'ptid:peers:alice:xyz' }) },
      })
    }
    throw new Error(`unexpected cmd ${parsed.cmd}`)
  })
  const result = await provisionAccount({
    env: envWithPhrase,
    accounts,
    gateway: 'http://127.0.0.1:5130',
    fetchImpl,
  })
  assert.equal(result.action, 'already_active')
  assert.equal(calls.length, 1)
})

test('bootstrap continues through window-backed arms when gateway session matches', async () => {
  const generated = Array(23).fill('abandon').concat('art').join(' ')
  const { fetchImpl, calls } = gatewayMock((parsed) => {
    if (parsed.cmd === 'acceptance_current_session') {
      return jsonResponse({
        ok: true,
        data: { status: JSON.stringify({ actor_ptid: 'ptid:peers:alice:xyz' }) },
      })
    }
    if (parsed.cmd === 'recovery_status') {
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ exists: false }) } })
    }
    if (parsed.cmd === 'recovery_generate_phrase') {
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ words: generated.split(' ') }) } })
    }
    if (parsed.cmd === 'recovery_create_revision') {
      return jsonResponse({
        ok: true,
        data: { status: JSON.stringify({ backup: { backupId: 'b2' }, recoveryEpoch: 1 }) },
      })
    }
    throw new Error(`unexpected cmd ${parsed.cmd}`)
  })
  const result = await provisionAccount({
    env: { PT_TEST_ACTOR: 'alice' },
    accounts,
    gateway: 'http://127.0.0.1:5130',
    fetchImpl,
    bootstrap: true,
  })
  assert.equal(result.action, 'bootstrapped')
  assert.equal(result.backupId, 'b2')
  assert.ok(!calls.some((c) => c.cmd === 'access_start'))
})

test('provision refuses a mismatched gateway actor', async () => {
  const { fetchImpl } = gatewayMock((parsed) => {
    if (parsed.cmd === 'acceptance_current_session') {
      return jsonResponse({
        ok: true,
        data: { status: JSON.stringify({ actor_ptid: 'ptid:peers:bob:xyz' }) },
      })
    }
    throw new Error(`unexpected cmd ${parsed.cmd}`)
  })
  await assert.rejects(
    () => provisionAccount({ env: envWithPhrase, accounts, fetchImpl }),
    /refusing to switch actors/,
  )
})

test('provision logs in and restores when backup exists', async () => {
  const { fetchImpl, calls } = gatewayMock((parsed) => {
    if (parsed.cmd === 'acceptance_current_session') {
      return jsonResponse({ ok: false, error: { code: 'UNAUTHORIZED', message: 'auth required' } }, 401)
    }
    if (parsed.cmd === 'access_start') {
      return jsonResponse({
        ok: true,
        data: { decision: { attemptId: 'a1', gates: [{ gateId: 'auth.login', gateType: 2 }] } },
      })
    }
    if (parsed.cmd === 'access_submit_login') {
      return jsonResponse({ ok: true, data: { decision: { status: 'authenticated' } } })
    }
    if (parsed.cmd === 'recovery_status') {
      return jsonResponse({
        ok: true,
        data: { status: JSON.stringify({ exists: true, readiness: 'inactive' }) },
      })
    }
    if (parsed.cmd === 'recovery_restore_latest') {
      assert.equal(parsed.args.input.recoveryPhrase, envWithPhrase.PT_TEST_RECOVERY_PHRASE_ALICE)
      return jsonResponse({
        ok: true,
        data: { status: JSON.stringify({ actorPtid: 'ptid:peers:alice:xyz', deviceId: 'dev-1' }) },
      })
    }
    throw new Error(`unexpected cmd ${parsed.cmd}`)
  })
  const result = await provisionAccount({
    env: envWithPhrase,
    accounts,
    gateway: 'http://127.0.0.1:5130',
    fetchImpl,
  })
  assert.equal(result.action, 'restored')
  assert.equal(result.deviceId, 'dev-1')
  assert.ok(calls.some((c) => c.cmd === 'recovery_restore_latest'))
})

test('provision fails with MISSING_PHRASE when profile lacks phrase', async () => {
  const { fetchImpl } = gatewayMock((parsed) => {
    if (parsed.cmd === 'acceptance_current_session') {
      return jsonResponse({ ok: false, error: { code: 'UNAUTHORIZED' } }, 401)
    }
    if (parsed.cmd === 'access_start') {
      return jsonResponse({
        ok: true,
        data: { decision: { attemptId: 'a1', gates: [{ gateId: 'auth.login', gateType: 2 }] } },
      })
    }
    if (parsed.cmd === 'access_submit_login') {
      return jsonResponse({ ok: true, data: { decision: { status: 'authenticated' } } })
    }
    if (parsed.cmd === 'recovery_status') {
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ exists: true }) } })
    }
    throw new Error(`unexpected cmd ${parsed.cmd}`)
  })
  await assert.rejects(
    () => provisionAccount({ env: { PT_TEST_ACTOR: 'alice' }, accounts, fetchImpl }),
    /PT_TEST_RECOVERY_PHRASE_ALICE is not configured/,
  )
})

test('provision reports NO_BACKUP when the actor has no revision', async () => {
  const { fetchImpl } = gatewayMock((parsed) => {
    if (parsed.cmd === 'acceptance_current_session') {
      return jsonResponse({ ok: false, error: { code: 'UNAUTHORIZED' } }, 401)
    }
    if (parsed.cmd === 'access_start') {
      return jsonResponse({
        ok: true,
        data: { decision: { attemptId: 'a1', gates: [{ gateId: 'auth.login', gateType: 2 }] } },
      })
    }
    if (parsed.cmd === 'access_submit_login') {
      return jsonResponse({ ok: true, data: { decision: { status: 'authenticated' } } })
    }
    if (parsed.cmd === 'recovery_status') {
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ exists: false }) } })
    }
    throw new Error(`unexpected cmd ${parsed.cmd}`)
  })
  await assert.rejects(
    () => provisionAccount({ env: envWithPhrase, accounts, fetchImpl }),
    /no recovery backup exists/,
  )
})

test('provision bootstrap generates phrase and creates the first backup', async () => {
  const generated = Array(23).fill('abandon').concat('art').join(' ')
  const { fetchImpl, calls } = gatewayMock((parsed) => {
    if (parsed.cmd === 'acceptance_current_session') {
      return jsonResponse({ ok: false, error: { code: 'UNAUTHORIZED' } }, 401)
    }
    if (parsed.cmd === 'access_start') {
      return jsonResponse({
        ok: true,
        data: { decision: { attemptId: 'a1', gates: [{ gateId: 'auth.login', gateType: 2 }] } },
      })
    }
    if (parsed.cmd === 'access_submit_login') {
      return jsonResponse({ ok: true, data: { decision: { status: 'authenticated' } } })
    }
    if (parsed.cmd === 'recovery_status') {
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ exists: false }) } })
    }
    if (parsed.cmd === 'recovery_generate_phrase') {
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ words: generated.split(' ') }) } })
    }
    if (parsed.cmd === 'recovery_create_revision') {
      assert.equal(parsed.args.input.recoveryPhrase, generated)
      return jsonResponse({
        ok: true,
        data: { status: JSON.stringify({ backup: { backupId: 'b1' }, recoveryEpoch: 1 }) },
      })
    }
    throw new Error(`unexpected cmd ${parsed.cmd}`)
  })
  const result = await provisionAccount({
    env: { PT_TEST_ACTOR: 'alice' },
    accounts,
    fetchImpl,
    bootstrap: true,
  })
  assert.equal(result.action, 'bootstrapped')
  assert.equal(result.phrase, generated)
  assert.equal(result.backupId, 'b1')
  assert.ok(calls.some((c) => c.cmd === 'recovery_create_revision'))
})

const LOGIN_MOCKS = {
  access_start: () => jsonResponse({
    ok: true,
    data: { decision: { attemptId: 'a1', gates: [{ gateId: 'auth.login', gateType: 2 }] } },
  }),
  access_submit_login: () => jsonResponse({
    ok: true,
    data: { decision: { status: 'authenticated' } },
  }),
}

test('ensure generates and writes back the phrase for a first-time station', async () => {
  const generated = Array(23).fill('abandon').concat('art').join(' ')
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'env-repo-'))
  const writebacks = []
  const { fetchImpl, calls } = gatewayMock((parsed) => {
    if (parsed.cmd === 'acceptance_current_session') {
      return jsonResponse({ ok: false, error: { code: 'UNAUTHORIZED' } }, 401)
    }
    if (LOGIN_MOCKS[parsed.cmd]) return LOGIN_MOCKS[parsed.cmd]()
    if (parsed.cmd === 'recovery_status') {
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ exists: false }) } })
    }
    if (parsed.cmd === 'recovery_generate_phrase') {
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ words: generated.split(' ') }) } })
    }
    if (parsed.cmd === 'recovery_create_revision') {
      return jsonResponse({
        ok: true,
        data: { status: JSON.stringify({ backup: { backupId: 'b1' }, recoveryEpoch: 1 }) },
      })
    }
    throw new Error(`unexpected cmd ${parsed.cmd}`)
  })
  const env = { PT_TEST_ACTOR: 'alice', PT_ENV_REPO: tmpRepo, PT_TEST_PROFILE: 'two' }
  const expectedPath = resolveProfileEnvPath(env)
  const result = await provisionAccount({
    env,
    accounts,
    fetchImpl,
    ensure: true,
    sleepImpl: async () => {},
    writebackImpl: async (filePath, username, phrase) => {
      writebacks.push({ filePath, username, phrase })
      return filePath
    },
  })
  assert.equal(result.action, 'bootstrapped')
  assert.equal(result.phraseGenerated, true)
  assert.equal(result.phrase, generated)
  assert.deepEqual(writebacks, [{ filePath: expectedPath, username: 'alice', phrase: generated }])
  assert.ok(calls.some((c) => c.cmd === 'access_submit_login'))
})

test('ensure recreates a backup with the stored phrase after a station reset', async () => {
  const { fetchImpl, calls } = gatewayMock((parsed) => {
    if (parsed.cmd === 'acceptance_current_session') {
      return jsonResponse({ ok: false, error: { code: 'UNAUTHORIZED' } }, 401)
    }
    if (LOGIN_MOCKS[parsed.cmd]) return LOGIN_MOCKS[parsed.cmd]()
    if (parsed.cmd === 'recovery_status') {
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ exists: false }) } })
    }
    if (parsed.cmd === 'recovery_create_revision') {
      assert.equal(parsed.args.input.recoveryPhrase, ALICE_PHRASE)
      return jsonResponse({
        ok: true,
        data: { status: JSON.stringify({ backup: { backupId: 'b2' }, recoveryEpoch: 1 }) },
      })
    }
    throw new Error(`unexpected cmd ${parsed.cmd}`)
  })
  const result = await provisionAccount({
    env: envWithPhrase,
    accounts,
    fetchImpl,
    ensure: true,
    sleepImpl: async () => {},
  })
  assert.equal(result.action, 'backup_created')
  assert.equal(result.phraseGenerated, false)
  assert.ok(!calls.some((c) => c.cmd === 'recovery_generate_phrase'))
})

test('ensure restores when a backup already exists', async () => {
  const { fetchImpl, calls } = gatewayMock((parsed) => {
    if (parsed.cmd === 'acceptance_current_session') {
      return jsonResponse({
        ok: true,
        data: { status: JSON.stringify({ actor_ptid: 'ptid:peers:alice:xyz' }) },
      })
    }
    if (parsed.cmd === 'recovery_status') {
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ exists: true }) } })
    }
    if (parsed.cmd === 'recovery_restore_latest') {
      return jsonResponse({
        ok: true,
        data: { status: JSON.stringify({ actorPtid: 'ptid:peers:alice:xyz' }) },
      })
    }
    throw new Error(`unexpected cmd ${parsed.cmd}`)
  })
  const result = await provisionAccount({
    env: envWithPhrase,
    accounts,
    fetchImpl,
    ensure: true,
    sleepImpl: async () => {},
  })
  assert.equal(result.action, 'restored')
  assert.ok(calls.some((c) => c.cmd === 'recovery_restore_latest'))
})

test('ensure retries window-backed arms until the webview is ready', async () => {
  const generated = Array(23).fill('abandon').concat('art').join(' ')
  let generateCalls = 0
  const sleeps = []
  const { fetchImpl } = gatewayMock((parsed) => {
    if (parsed.cmd === 'acceptance_current_session') {
      return jsonResponse({ ok: false, error: { code: 'UNAUTHORIZED' } }, 401)
    }
    if (LOGIN_MOCKS[parsed.cmd]) return LOGIN_MOCKS[parsed.cmd]()
    if (parsed.cmd === 'recovery_status') {
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ exists: false }) } })
    }
    if (parsed.cmd === 'recovery_generate_phrase') {
      generateCalls += 1
      if (generateCalls === 1) {
        return jsonResponse({
          ok: false,
          error: { code: 'INTERNAL_ERROR', message: 'the webview must be signed in and ready' },
        }, 500)
      }
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ words: generated.split(' ') }) } })
    }
    if (parsed.cmd === 'recovery_create_revision') {
      return jsonResponse({
        ok: true,
        data: { status: JSON.stringify({ backup: { backupId: 'b1' }, recoveryEpoch: 1 }) },
      })
    }
    throw new Error(`unexpected cmd ${parsed.cmd}`)
  })
  const result = await provisionAccount({
    env: { PT_TEST_ACTOR: 'alice' },
    accounts,
    fetchImpl,
    ensure: true,
    sleepImpl: async (ms) => sleeps.push(ms),
    writebackImpl: async () => null,
  })
  assert.equal(result.action, 'bootstrapped')
  assert.equal(generateCalls, 2)
  assert.deepEqual(sleeps, [2000])
})

test('writebackRecoveryPhrase replaces an empty slot and appends a missing key', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profile-env-'))
  const file = path.join(dir, 'profile.env.example')
  fs.writeFileSync(file, 'PT_TEST_ACTOR=alice\nPT_TEST_RECOVERY_PHRASE_ALICE=\nOTHER=keep\n', { mode: 0o640 })
  const phrase = Array(23).fill('abandon').concat('art').join(' ')
  assert.equal(writebackRecoveryPhrase(file, 'alice', phrase), file)
  const updated = fs.readFileSync(file, 'utf8')
  assert.match(updated, new RegExp(`PT_TEST_RECOVERY_PHRASE_ALICE="${phrase.replaceAll(' ', '\\s+')}"`))
  assert.match(updated, /OTHER=keep/)
  assert.equal(fs.statSync(file).mode & 0o777, 0o640)

  const missing = path.join(dir, 'other.env')
  fs.writeFileSync(missing, 'PT_TEST_ACTOR=bob\n')
  writebackRecoveryPhrase(missing, 'bob', phrase)
  assert.match(fs.readFileSync(missing, 'utf8'), /PT_TEST_RECOVERY_PHRASE_BOB=/)
})

test('resolveAccountConfig reads the runtime phrase cache fallback', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phrase-cache-'))
  const cache = path.join(dir, 'recovery-phrase-alice.secret')
  fs.writeFileSync(cache, `${ALICE_PHRASE}\n`, { mode: 0o600 })
  const config = resolveAccountConfig({
    env: { PT_TEST_ACTOR: 'alice', PT_TEST_RECOVERY_CACHE_FILE: cache },
    accounts,
  })
  assert.equal(config.phrase, ALICE_PHRASE)
})

test('provision maps restore Conflict to restart_required', async () => {
  const { fetchImpl } = gatewayMock((parsed) => {
    if (parsed.cmd === 'acceptance_current_session') {
      return jsonResponse({ ok: false, error: { code: 'UNAUTHORIZED' } }, 401)
    }
    if (parsed.cmd === 'access_start') {
      return jsonResponse({
        ok: true,
        data: { decision: { attemptId: 'a1', gates: [{ gateId: 'auth.login', gateType: 2 }] } },
      })
    }
    if (parsed.cmd === 'access_submit_login') {
      return jsonResponse({ ok: true, data: { decision: { status: 'authenticated' } } })
    }
    if (parsed.cmd === 'recovery_status') {
      return jsonResponse({ ok: true, data: { status: JSON.stringify({ exists: true }) } })
    }
    if (parsed.cmd === 'recovery_restore_latest') {
      return jsonResponse({ ok: false, error: { code: 'Conflict', message: 'exclusive ownership' } }, 409)
    }
    throw new Error(`unexpected cmd ${parsed.cmd}`)
  })
  const result = await provisionAccount({
    env: envWithPhrase,
    accounts,
    fetchImpl,
  })
  assert.equal(result.action, 'restart_required')
})
