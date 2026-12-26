import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePresetAccounts, loadTestAccounts, DEFAULT_ACTOR_YML } from './test-accounts.mjs'

const SAMPLE = `
peers:
  actor:
    dev_seed_enabled: true
    preset_users:
      - id: "https://station.local/actor/alice"
        username: "alice"
        email: "alice@p.t"
        display_name: "Alice \${PEERS_NODE_LABEL}"
        password: "1"
      - id: "https://station.local/actor/bob"
        username: bob
        email: bob@p.t
        password: 1
`

test('parsePresetAccounts extracts username/email/password per entry', () => {
  const accounts = parsePresetAccounts(SAMPLE)
  assert.equal(accounts.length, 2)
  assert.deepEqual(accounts[0], { username: 'alice', email: 'alice@p.t', password: '1' })
  assert.equal(accounts[1].username, 'bob')
  assert.equal(accounts[1].password, '1')
})

test('parsePresetAccounts returns empty without preset_users', () => {
  assert.deepEqual(parsePresetAccounts('peers:\n  actor: {}\n'), [])
})

test('the real actor.yml declares the canonical four accounts with password 1', () => {
  const accounts = loadTestAccounts(DEFAULT_ACTOR_YML)
  assert.deepEqual(accounts.map((a) => a.username), ['alice', 'bob', 'carol', 'dave'])
  for (const a of accounts) {
    assert.match(a.email, /@p\.t$/)
    assert.equal(a.password, '1')
  }
})
