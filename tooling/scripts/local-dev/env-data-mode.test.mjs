import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const execFileAsync = promisify(execFile)
const here = path.dirname(fileURLToPath(import.meta.url))
const script = path.join(here, 'env-data-mode.sh')

async function resolve(env = {}) {
  const { stdout, stderr } = await execFileAsync('bash', [script], {
    env: { PATH: process.env.PATH, ...env },
  })
  const out = {}
  for (const line of stdout.split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)='(.*)'$/)
    if (m) out[m[1]] = m[2]
  }
  return { out, stderr }
}

async function resolveExpectFail(env = {}) {
  await assert.rejects(() => execFileAsync('bash', [script], { env: { PATH: process.env.PATH, ...env } }))
}

test('defaults to seeded with seed enabled and client provisioning on', async () => {
  const { out } = await resolve({ PT_ENV_DATA_MODE: '', MODE: '', PT_DATA_MODE: '' })
  assert.equal(out.PT_ENV_DATA_MODE, 'seeded')
  assert.equal(out.PEERS_ACTOR_DEV_SEED_ENABLED, 'true')
  assert.equal(out.PT_DATA_RESET, 'true')
  assert.equal(out.PT_DATA_PROVISION_CLIENTS, 'true')
  assert.equal(out.PT_DATA_PAIR, 'desktop:bob,mobile:alice')
})

test('clean mode disables seed and client provisioning but still resets', async () => {
  const { out } = await resolve({ MODE: 'clean' })
  assert.equal(out.PT_ENV_DATA_MODE, 'clean')
  assert.equal(out.PEERS_ACTOR_DEV_SEED_ENABLED, 'false')
  assert.equal(out.PT_DATA_RESET, 'true')
  assert.equal(out.PT_DATA_PROVISION_CLIENTS, 'false')
})

test('accepts aliases and normalizes case/whitespace', async () => {
  for (const [raw, expected] of [
    ['SEED', 'seeded'],
    [' 数据 ', 'seeded'],
    ['EMPTY', 'clean'],
    ['pure', 'clean'],
  ]) {
    const { out } = await resolve({ PT_ENV_DATA_MODE: raw })
    assert.equal(out.PT_ENV_DATA_MODE, expected, `alias ${raw}`)
  }
})

test('explicit provision/reset overrides win', async () => {
  const { out } = await resolve({ MODE: 'clean', PT_DATA_PROVISION_CLIENTS: 'true', PT_DATA_RESET: 'false' })
  assert.equal(out.PT_DATA_PROVISION_CLIENTS, 'true')
  assert.equal(out.PT_DATA_RESET, 'false')
})

test('custom pair passes through', async () => {
  const { out } = await resolve({ PT_DATA_PAIR: 'desktop:alice,mobile:bob' })
  assert.equal(out.PT_DATA_PAIR, 'desktop:alice,mobile:bob')
})

test('invalid mode fails closed', async () => {
  await resolveExpectFail({ PT_ENV_DATA_MODE: 'nope' })
})

test('invalid boolean fails closed', async () => {
  await resolveExpectFail({ PT_DATA_RESET: 'maybe' })
})
