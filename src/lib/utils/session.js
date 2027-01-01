// src/lib/utils/session.js
//
// Is this account still allowed to use MEDLI right now?
// Tokens live for up to 30 days, so the role inside a token can be old and
// the account may since have been blocked. Every signed-in request, refresh
// and OTP login asks the database through this one function.

import { prisma } from '../prisma.js'

const OBJECT_ID = /^[a-f\d]{24}$/i

const refuse = (status, code, error) => ({ ok: false, status, code, error })

/** Hospital / lab / doctor behind a staff login: linked, active, approved. */
export async function checkStaffEntity(user) {
  if (user.role === 'hospital_admin' || user.role === 'lab_admin') {
    const isLab = user.role === 'lab_admin'
    const label = isLab ? 'Lab' : 'Hospital'
    const entity = await prisma[isLab ? 'lab' : 'hospital'].findFirst({
      where:  { adminUserId: user.id },
      select: { name: true, isActive: true, isApproved: true },
    })
    if (!entity) {
      return refuse(403, 'ENTITY_DISABLED', `No ${label.toLowerCase()} is linked to this account. Contact support.`)
    }
    if (!entity.isActive) {
      return refuse(403, 'ENTITY_DISABLED', `${label} "${entity.name}" has been disabled. Contact support.`)
    }
    if (!entity.isApproved) {
      return refuse(403, 'ENTITY_DISABLED', `${label} "${entity.name}" is pending approval.`)
    }
  }

  if (user.role === 'doctor') {
    const doctor = await prisma.doctor.findFirst({
      where:  { userId: user.id },
      select: { name: true, isActive: true },
    })
    if (!doctor) {
      return refuse(403, 'ENTITY_DISABLED', 'No doctor profile is linked to this account. Contact support.')
    }
    if (!doctor.isActive) {
      return refuse(403, 'ENTITY_DISABLED', `Doctor profile for "${doctor.name}" has been disabled. Contact support.`)
    }
  }

  return { ok: true }
}

/**
 * Load the account fresh. Returns { ok: true, user } or
 * { ok: false, status, code, error }. Database errors are thrown, so an
 * outage is never mistaken for "logged out".
 */
export async function loadActiveUser(userId, token = null) {
  if (!OBJECT_ID.test(String(userId || ''))) {
    return refuse(401, 'INVALID_SESSION', 'Please log in again.')
  }

  const [user, loggedOut] = await Promise.all([
    prisma.user.findUnique({
      where:  { id: String(userId) },
      select: { id: true, role: true, phone: true, email: true, isBlocked: true, sessionsValidFrom: true },
    }),
    token?.sid ? prisma.endedSession.findUnique({ where: { id: token.sid } }) : null,
  ])
  const before = user?.sessionsValidFrom && token?.iat && token.iat < Math.floor(user.sessionsValidFrom.getTime() / 1000)
  if (user && (loggedOut || before)) return refuse(401, 'SESSION_ENDED', 'Please log in again.')
  if (!user) return refuse(401, 'ACCOUNT_NOT_FOUND', 'This account no longer exists.')
  if (user.isBlocked) return refuse(403, 'ACCOUNT_BLOCKED', 'Account blocked. Contact support.')

  const entity = await checkStaffEntity(user)
  if (!entity.ok) return entity

  return { ok: true, user }
}

/** End one login everywhere it is used. `token` is a decoded access or refresh token. */
export async function endSession(token) {
  if (!token?.sid) return
  const expiresAt = new Date(Date.now() + 31 * 86400000) // longer than any refresh token lives
  await prisma.endedSession.upsert({
    where:  { id: token.sid },
    create: { id: token.sid, expiresAt },
    update: {},
  })
  await prisma.endedSession.deleteMany({ where: { expiresAt: { lt: new Date() } } })
}
