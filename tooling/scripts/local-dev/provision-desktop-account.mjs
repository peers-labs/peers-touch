#!/usr/bin/env node
// provision-desktop-account.mjs — Profile-driven dev/test account injection.
//
// Mirrors the acceptance task-workbench Gateway client pattern
// (tooling/acceptance/closures/task-workbench/lib/gateway.mjs): it drives the
// real dev/acceptance Tauri binary over its loopback HTTP gateway. The profile
// supplies the actor selection and its recovery phrase; this script performs
// the password login (when no gateway session is bound) and restores the
// actor's recovery archive through the dev-only `recovery_*` gateway arms.
//
// `--ensure` is the automatic path used by `make desktop` / data
// provisioning: when no backup exists it generates a phrase on the ready
// webview, creates the revision, and writes the phrase back into the profile
// definition (`PT_ENV_PROFILE_FILE` or `$PT_ENV_REPO/peers-touch/<profile>/...`);
// when a backup exists it restores with the stored phrase. After a Station data
// reset the stored phrase is reused to recreate the backup. Writeback never
// commits; the env repository sync agent owns that.
//
// Environment:
//   PT_TEST_ACTOR                    username, e.g. alice (default: alice)
//   PT_TEST_RECOVERY_PHRASE_<NAME>  24-word phrase for the actor
//   PT_TEST_RECOVERY_PHRASE          fallback phrase for the selected actor
//   PT_TEST_ACTOR_PASSWORD          override actor.yml password (default "1")
//   PT_TEST_RECOVERY_ENSURE=1       same as --ensure
//   PT_TEST_RECOVERY_BOOTSTRAP=1     explicit first-backup generation
//   PT_ENV_REPO / PT_TEST_PROFILE    profile env repository/name for writeback
//   PT_TEST_RECOVERY_CACHE_FILE     local 0600 phrase cache fallback
//   PT_DESKTOP_APP_GATEWAY_PORT     gateway port (or PT_GATEWAY_URL)
//
// Exit codes:
//   0  skipped / already active / restored / ensured
//   2  actor configured but recovery phrase missing
//   3  no recovery backup exists and auto-create was not enabled
//   4  restore conflict; restart the desktop once and retry
//   5  an unrelated actor session is bound; do not hijack it
//   1  other failure
//
// Usage:
//   node provision-desktop-account.mjs [--actor alice] [--ensure] [--json]

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadTestAccounts } from './test-accounts.mjs'
import {
  loginDesktopIdentity,
  resolveGatewayUrl,
} from './provision-desktop-identity.mjs'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))

// Window-backed Secure Content startup can lag the gateway by several seconds.
const WINDOW_READY_ATTEMPTS = 60
const WINDOW_READY_DELAY_MS = 2_000
const WINDOW_NOT_READY = /webview must be signed in|window session|no active window|secure content.*(unavailable|not ready)/iu

const DEFAULT_ACTOR = 'alice'
const EXIT = {
  OK: 0,
  MISSING_PHRASE: 2,
  NO_BACKUP: 3,
  RESTART_REQUIRED: 4,
  ACTOR_MISMATCH: 5,
  ERROR: 1,
}

export function phraseEnvKey(username) {
  return `PT_TEST_RECOVERY_PHRASE_${username.toUpperCase()}`
}

// Canonical git-crypt-encrypted profile definition that stores the shared,
// per-Station recovery phrase. Callers that run under devctl pass explicit
// PT_ENV_REPO / PT_TEST_PROFILE so acceptance workspaces do not depend on the
// sibling-directory layout.
export function resolveProfileEnvPath(env = process.env, profileName) {
  if (env.PT_ENV_PROFILE_FILE) return path.resolve(env.PT_ENV_PROFILE_FILE)
  const profile = (
    profileName
    || env.PT_TEST_PROFILE
    || env.PT_DEV_PROFILE
    || env.PT_STATION_NAME
    || ''
  ).trim()
  if (!profile) return null
  const envRepo = env.PT_ENV_REPO
    ? path.resolve(env.PT_ENV_REPO)
    : path.resolve(SCRIPT_DIR, '..', '..', '..', '..', 'env')
  return path.join(envRepo, 'peers-touch', profile, 'profile.env.example')
}

function readPhraseCache(env) {
  const cacheFile = env.PT_TEST_RECOVERY_CACHE_FILE
  if (!cacheFile) return ''
  try {
    return fs.readFileSync(cacheFile, 'utf8').trim()
  } catch {
    return ''
  }
}

// Write the generated phrase back into the profile definition without
// committing it: the env repository is owned by the sync agent. Returns the
// file path, or null when no profile definition is available.
export function writebackRecoveryPhrase(filePath, username, phrase) {
  if (!filePath || !fs.existsSync(filePath)) return null
  const key = phraseEnvKey(username)
  const line = `${key}="${phrase}"`
  let text = fs.readFileSync(filePath, 'utf8')
  const pattern = new RegExp(`^${key}=.*$`, 'mu')
  if (pattern.test(text)) {
    text = text.replace(pattern, line)
  } else {
    if (text.length > 0 && !text.endsWith('\n')) text += '\n'
    text += `${line}\n`
  }
  const mode = fs.statSync(filePath).mode & 0o777
  const tmp = `${filePath}.tmp-${process.pid}`
  fs.writeFileSync(tmp, text, { mode })
  fs.renameSync(tmp, filePath)
  return filePath
}

function writePhraseCache(cacheFile, phrase) {
  if (!cacheFile) return
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true })
  const tmp = `${cacheFile}.tmp-${process.pid}`
  fs.writeFileSync(tmp, phrase, { mode: 0o600 })
  fs.renameSync(tmp, cacheFile)
}

// Resolve the selected actor's email/password/phrase from the canonical
// actor.yml inventory plus profile environment. Returns null when no actor is
// selected, so callers can skip injection on profiles without test actors.
export function resolveAccountConfig({
  env = process.env,
  accounts = loadTestAccounts(),
  actorOverride,
} = {}) {
  const username = (actorOverride || env.PT_TEST_ACTOR || '').trim().toLowerCase()
  if (!username) return null
  const account = accounts.find((item) => item.username === username)
  if (!account) {
    throw new Error(`PT_TEST_ACTOR=${username} is not declared in actor.yml`)
  }
  const phrase = (
    env[phraseEnvKey(username)]
    || env.PT_TEST_RECOVERY_PHRASE
    || readPhraseCache(env)
    || ''
  ).trim()
  const password = env.PT_TEST_ACTOR_PASSWORD || account.password || '1'
  return {
    username,
    email: account.email,
    password,
    phrase,
  }
}

// Gateway `AppResult<StubPayload>` wraps the command payload as a JSON string
// in `data.status`; tolerate both shapes.
export function decodeStub(body) {
  const data = body?.data
  if (!data) return null
  if (typeof data.status === 'string') {
    try {
      return JSON.parse(data.status)
    } catch {
      return { status: data.status }
    }
  }
  return data
}

export function actorPtIdMatches(actorPtId, username) {
  if (!actorPtId) return false
  // PTID shape is `ptid:<namespace>:<username>:...`; match the username segment.
  return actorPtId.split(':').includes(username)
}

function createGatewayClient({ baseUrl, fetchImpl = fetch }) {
  async function cmd(name, input = {}) {
    const response = await fetchImpl(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cmd: name, args: { input } }),
    })
    let body
    try {
      body = await response.json()
    } catch {
      throw new Error(`gateway ${name} returned non-JSON response (${response.status})`)
    }
    if (!response.ok || body?.ok === false) {
      const error = new Error(body?.error?.message || `gateway ${name} failed (${response.status})`)
      error.code = body?.error?.code
      error.details = body?.error?.details
      error.body = body
      throw error
    }
    return body
  }

  return {
    cmd,
    async currentSession() {
      try {
        const body = await cmd('acceptance_current_session')
        return decodeStub(body)
      } catch (error) {
        if (String(error.code || '').toUpperCase() === 'UNAUTHORIZED') return null
        throw error
      }
    },
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Window-backed recovery arms fail until the webview Secure Content supervisor
// is registered. Retry only that readiness race; every other error surfaces.
async function withWindowReady(operation, {
  attempts = WINDOW_READY_ATTEMPTS,
  delayMs = WINDOW_READY_DELAY_MS,
  sleepImpl = sleep,
} = {}) {
  let lastError
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      lastError = error
      if (!WINDOW_NOT_READY.test(error?.message || '')) throw error
      await sleepImpl(delayMs)
    }
  }
  throw lastError
}

// Injectable for tests; defaults to git-crypt profile writeback + local cache.
async function defaultPersistPhrase({ env, username, phrase, writebackImpl }) {
  const filePath = resolveProfileEnvPath(env)
  const written = writebackImpl
    ? await writebackImpl(filePath, username, phrase)
    : writebackRecoveryPhrase(filePath, username, phrase)
  writePhraseCache(env.PT_TEST_RECOVERY_CACHE_FILE, phrase)
  return { profileEnvFile: written ?? null }
}

// Inject the profile actor into a running dev/acceptance desktop gateway.
export async function provisionAccount({
  env = process.env,
  actorOverride,
  gateway,
  port,
  fetchImpl = fetch,
  accounts = loadTestAccounts(),
  bootstrap = false,
  ensure = false,
  writebackImpl = null,
  sleepImpl = sleep,
} = {}) {
  const autoCreate = bootstrap
    || ensure
    || env.PT_TEST_RECOVERY_BOOTSTRAP === '1'
    || env.PT_TEST_RECOVERY_ENSURE === '1'
  const explicitBootstrap = bootstrap || env.PT_TEST_RECOVERY_BOOTSTRAP === '1'
  const config = resolveAccountConfig({ env, accounts, actorOverride })
  if (!config) {
    return { action: 'skipped', reason: 'no PT_TEST_ACTOR configured' }
  }

  const baseUrl = resolveGatewayUrl({ gateway, port, env })
  const client = createGatewayClient({ baseUrl, fetchImpl })

  const current = await client.currentSession()
  if (current) {
    if (actorPtIdMatches(current.actor_ptid, config.username)) {
      // Backup creation targets the window-backed Secure Content runtime,
      // which is independent of the gateway session; an existing matching
      // gateway session must not short-circuit ensure/bootstrap.
      if (!autoCreate) {
        return {
          action: 'already_active',
          actor: config.username,
          gateway: baseUrl,
          actorPtid: current.actor_ptid,
        }
      }
    } else {
      const error = new Error(
        `gateway session belongs to ${current.actor_ptid}, not ${config.username}; refusing to switch actors`,
      )
      error.code = 'ACTOR_MISMATCH'
      throw error
    }
  }

  // Login only when there is no bound gateway session. Explicit bootstrap
  // reuses the active webview session (no competing login, Station allows one
  // session); ensure reuses an existing matching gateway session as well.
  if (!explicitBootstrap && !current) {
    await loginDesktopIdentity({
      account: config.email,
      password: config.password,
      gateway: baseUrl,
      fetchImpl,
      env,
    })
  }

  let status = {}
  try {
    status = decodeStub(await client.cmd('recovery_status')) || {}
  } catch (error) {
    // Explicit bootstrap arms authenticate against the live webview session
    // directly; a missing gateway session must not block one-time creation.
    if (!explicitBootstrap || String(error.code || '').toUpperCase() !== 'UNAUTHORIZED') throw error
  }
  if (!status.exists) {
    if (!autoCreate) {
      const error = new Error(
        `no recovery backup exists for ${config.username}; run with --ensure (or --bootstrap) once, or create it via Settings backup, then store the phrase in the profile`,
      )
      error.code = 'NO_BACKUP'
      error.details = status
      throw error
    }
    // Ensure after a Station data reset: recreate the archive with the phrase
    // already stored for this actor. Only a truly first-time setup generates a
    // new phrase, which is then written back to the profile definition.
    let phrase = config.phrase
    let generated = false
    if (!phrase) {
      const phraseBody = await withWindowReady(
        () => client.cmd('recovery_generate_phrase'),
        { sleepImpl },
      )
      const phraseStatus = decodeStub(phraseBody) || {}
      const words = phraseStatus.words
      if (!Array.isArray(words) || words.length !== 24) {
        throw new Error('recovery_generate_phrase did not return 24 words')
      }
      phrase = words.join(' ')
      generated = true
    }
    const createBody = await withWindowReady(
      () => client.cmd('recovery_create_revision', { recoveryPhrase: phrase }),
      { sleepImpl },
    )
    const created = decodeStub(createBody) || {}
    writePhraseCache(env.PT_TEST_RECOVERY_CACHE_FILE, phrase)
    const persisted = generated
      ? await defaultPersistPhrase({ env, username: config.username, phrase, writebackImpl })
      : { profileEnvFile: null }
    return {
      action: generated ? 'bootstrapped' : 'backup_created',
      actor: config.username,
      gateway: baseUrl,
      phrase: generated ? phrase : undefined,
      phraseGenerated: generated,
      profileEnvFile: persisted.profileEnvFile,
      backupId: created?.backup?.backupId ?? null,
      recoveryEpoch: created?.recoveryEpoch ?? null,
    }
  }

  if (!config.phrase) {
    const error = new Error(
      `PT_TEST_RECOVERY_PHRASE_${config.username.toUpperCase()} is not configured for ${config.username}`,
    )
    error.code = 'MISSING_PHRASE'
    throw error
  }

  let restore
  try {
    const restoreBody = await client.cmd('recovery_restore_latest', {
      recoveryPhrase: config.phrase,
    })
    restore = decodeStub(restoreBody)
  } catch (error) {
    if (error.code === 'Conflict') {
      return {
        action: 'restart_required',
        actor: config.username,
        gateway: baseUrl,
        reason: error.message,
      }
    }
    throw error
  }

  writePhraseCache(env.PT_TEST_RECOVERY_CACHE_FILE, config.phrase)
  return {
    action: 'restored',
    actor: config.username,
    gateway: baseUrl,
    actorPtid: restore?.actorPtid,
    deviceId: restore?.deviceId,
    fingerprint: restore?.fingerprint,
  }
}

function parseArgs(argv) {
  const args = { env: process.env }
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--actor') args.actorOverride = argv[++i]
    else if (token === '--gateway') args.gateway = argv[++i]
    else if (token === '--port') args.port = argv[++i]
    else if (token === '--bootstrap') args.bootstrap = true
    else if (token === '--ensure') args.ensure = true
    else if (token === '--json') args.json = true
    else if (token === '--help' || token === '-h') args.help = true
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv)
  if (args.help) {
    process.stdout.write('Usage: provision-desktop-account.mjs [--actor USERNAME] [--gateway URL] [--ensure] [--bootstrap] [--json]\n')
    return EXIT.OK
  }
  let result
  try {
    result = await provisionAccount({
      ...args,
      bootstrap: Boolean(args.bootstrap),
      ensure: Boolean(args.ensure),
    })
  } catch (error) {
    const code = error.code
    const exitCode =
      code === 'MISSING_PHRASE' ? EXIT.MISSING_PHRASE
        : code === 'NO_BACKUP' ? EXIT.NO_BACKUP
          : code === 'ACTOR_MISMATCH' ? EXIT.ACTOR_MISMATCH
            : EXIT.ERROR
    const payload = { ok: false, code: code || 'ERROR', message: error.message }
    process.stderr.write(`${args.json ? JSON.stringify(payload) : `[ERROR] ${error.message}`}\n`)
    return exitCode
  }
  if (args.json) {
    process.stdout.write(`${JSON.stringify({ ok: true, ...result })}\n`)
  } else {
    process.stdout.write(`[OK] account provisioning: ${result.action} (${result.actor ?? '-'}) @ ${result.gateway ?? '-'}\n`)
    if (result.action === 'restart_required') {
      process.stdout.write('[NEXT] restart the desktop once so the webview bootstraps the restored identity.\n')
    }
  }
  return EXIT.OK
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((code) => process.exit(code))
}
