// src/lib/lock.js
//
// One thing at a time across every server: two patients can't take the same
// slot, and a coupon's last use can't be spent twice. The lock is a document
// whose _id is the key, and MongoDB never stores the same _id twice.

import { randomUUID } from 'node:crypto'
import { prisma } from './prisma.js'
import { HttpError } from './utils/httpError.js'

const HOLD_MS = 20_000 // a crashed request frees its lock after this
const WAIT_MS = 10_000

export async function withLock(key, work) {
  const token = randomUUID()
  const giveUpAt = Date.now() + WAIT_MS

  for (;;) {
    try {
      await prisma.lock.create({
        data: { id: key, token, expiresAt: new Date(Date.now() + HOLD_MS) },
      })
      break
    } catch (error) {
      if (error?.code !== 'P2002') throw error
    }
    await prisma.lock.deleteMany({ where: { id: key, expiresAt: { lt: new Date() } } })
    if (Date.now() > giveUpAt) {
      throw new HttpError(503, 'Many people are booking right now. Please try again.', 'BUSY')
    }
    await new Promise((resolve) => setTimeout(resolve, 60 + Math.random() * 90))
  }

  try {
    return await work()
  } finally {
    await prisma.lock
      .deleteMany({ where: { id: key, token } })
      .catch((error) => console.error('[Lock] release failed:', key, error?.message))
  }
}
