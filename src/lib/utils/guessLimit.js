// src/lib/utils/guessLimit.js
//
// Stops someone guessing a login code or password for one account. Counted per
// account, not per internet connection: many phones on a mobile network share
// one connection, and they must not lock each other out.

import { cache } from '@/lib/cache'

const WINDOW_SEC = 10 * 60
const MAX = { otp: 5, password: 10 }

export const TOO_MANY_GUESSES = 'Too many wrong attempts. Please try again in 10 minutes.'

const keyFor = (kind, account) => `guess:${kind}:${String(account || '').trim().toLowerCase()}`

export async function guessesUsedUp(kind, account) {
  return Number((await cache.get(keyFor(kind, account))) ?? 0) >= MAX[kind]
}

export async function countWrongGuess(kind, account) {
  const key = keyFor(kind, account)
  if ((await cache.incr(key)) === 1) await cache.expire(key, WINDOW_SEC)
}

export async function clearGuesses(kind, account) {
  await cache.del(keyFor(kind, account))
}
