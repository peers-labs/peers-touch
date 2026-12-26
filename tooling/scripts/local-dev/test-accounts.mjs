#!/usr/bin/env node
// test-accounts.mjs — Single-source inventory of the canonical dev/test actors.
//
// Parses apps/station/app/conf/actor.yml#preset_users so tooling never drifts
// from the accounts Station actually seeds. All preset accounts share the
// documented dev password (and PIN).
//
// Usage:
//   node test-accounts.mjs [--json] [--actor-yml PATH]
//   node test-accounts.mjs --emails
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_ACTOR_YML = path.resolve(here, '../../../apps/station/app/conf/actor.yml')

// Extract the preset_users sequence. Each entry starts with a "- id:" line and
// contains simple scalar fields (username/email/password). Avatars are long
// base64 scalars we deliberately ignore.
export function parsePresetAccounts(yamlText) {
  const presetIndex = yamlText.search(/^[ \t]*preset_users:[ \t]*$/m)
  if (presetIndex === -1) return []
  const tail = yamlText.slice(presetIndex)
  const blocks = tail.split(/\n[ \t]*- id:/).slice(1)
  const accounts = []
  for (const block of blocks) {
    const field = (name) => {
      const m = block.match(new RegExp(`^[ \\t]*${name}:[ \\t]*"?([^"\\n#]+?)"?[ \\t]*(?:#.*)?$`, 'm'))
      return m ? m[1].trim() : undefined
    }
    const username = field('username')
    const email = field('email')
    const password = field('password')
    if (username && email) accounts.push({ username, email, password: password ?? '1' })
  }
  return accounts
}

export function loadTestAccounts(actorYmlPath = DEFAULT_ACTOR_YML) {
  return parsePresetAccounts(readFileSync(actorYmlPath, 'utf8'))
}

function main() {
  const args = process.argv.slice(2)
  const asJson = args.includes('--json')
  const emailsOnly = args.includes('--emails')
  const ymlFlag = args.indexOf('--actor-yml')
  const ymlPath = ymlFlag !== -1 ? args[ymlFlag + 1] : DEFAULT_ACTOR_YML
  const accounts = loadTestAccounts(ymlPath)
  if (emailsOnly) {
    process.stdout.write(accounts.map((a) => a.email).join('\n') + '\n')
    return
  }
  if (asJson) {
    process.stdout.write(JSON.stringify(accounts, null, 2) + '\n')
    return
  }
  for (const a of accounts) {
    process.stdout.write(`${a.username.padEnd(6)} ${a.email.padEnd(16)} password=${a.password}\n`)
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main()
}
