#!/usr/bin/env node
// Run a command against the TEST environment.
//
//   node scripts/with-test-env.mjs <command> [args...]
//
// Loads .env, applies .env.test on top, points DATABASE_URL at the test
// database, then refuses to run unless everything is clearly non-production:
// test database name, local Redis, Cashfree sandbox, no real SMS key.
// Real process env beats .env files in both Next.js and dotenv, so the
// child sees these values even though it also reads .env.

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import dotenv from 'dotenv'

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const read = (f) => {
  const p = path.join(root, f)
  return fs.existsSync(p) ? dotenv.parse(fs.readFileSync(p)) : {}
}

const base = read('.env')
const test = read('.env.test')
if (!Object.keys(test).length) {
  console.error('[test-env] .env.test is missing')
  process.exit(1)
}

const env = { ...process.env, ...base, ...test, NODE_ENV: 'development' }

// Swap the database name: mongodb+srv://user:pass@host/<db>?opts
const dbName = test.TEST_DB_NAME || 'medli_test'
const dbUrlMatch = /^(mongodb(?:\+srv)?:\/\/[^/]+)\/?([^?]*)(\?.*)?$/.exec(base.DATABASE_URL || '')
if (!dbUrlMatch) {
  console.error('[test-env] Could not parse DATABASE_URL from .env')
  process.exit(1)
}
env.DATABASE_URL = `${dbUrlMatch[1]}/${dbName}${dbUrlMatch[3] || ''}`
const testDbInUrl = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/.exec(env.DATABASE_URL)?.[1] || ''

if (test.APP_PORT) env.PORT = test.APP_PORT

// Own token secrets, so a login from the test server never works on the
// live site (and the other way round).
for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
  if (test[key]) continue
  env[key] = createHash('sha256').update(`medli-test:${key}:${base[key] || ''}`).digest('hex')
}

// ── Safety checks ────────────────────────────────────────────────
const problems = []
if (!/test/i.test(testDbInUrl)) problems.push('database name must contain "test"')
if (!/^redis:\/\/(127\.0\.0\.1|localhost)[:/]/.test(env.REDIS_URL || '')) problems.push('REDIS_URL must be local')
if (env.CASHFREE_ENV !== 'sandbox') problems.push('CASHFREE_ENV must be sandbox')
if (env.MSG91_AUTH_KEY) problems.push('MSG91_AUTH_KEY must be empty (no real SMS)')

if (problems.length) {
  console.error('[test-env] Refusing to run:\n  - ' + problems.join('\n  - '))
  process.exit(1)
}

const [cmd, ...args] = process.argv.slice(2)
if (!cmd) {
  console.error('usage: node scripts/with-test-env.mjs <command> [args...]')
  process.exit(1)
}

console.log(`[test-env] db=${dbName} redis=${env.REDIS_URL} cashfree=sandbox → ${cmd} ${args.join(' ')}`)

const child = spawn(cmd, args, { cwd: root, env, stdio: 'inherit', shell: process.platform === 'win32' })
child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 0))
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig))
