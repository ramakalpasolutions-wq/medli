// src/lib/middleware/guards.js
//
// One-line route guards. Each returns null when the caller may proceed,
// or a ready-to-return 401/403 response.

import { NextResponse } from 'next/server'
import { verifyAuth } from './auth.middleware.js'
import { canManageLab } from '../utils/entityAccess.js'

const deny = (status, error) =>
  NextResponse.json({ success: false, error }, { status })

export async function guardSuperAdmin(request) {
  const user = await verifyAuth(request)
  if (!user) return { response: deny(401, 'Authentication required') }
  if (user.role !== 'super_admin') return { response: deny(403, 'Access denied') }
  return { user }
}

// Lab admin of this lab, or super admin.
export async function guardLabManager(request, labId) {
  const user = await verifyAuth(request)
  if (!user) return { response: deny(401, 'Authentication required') }
  if (!(await canManageLab(user, labId))) return { response: deny(403, 'Access denied') }
  return { user }
}

export async function guardSignedIn(request) {
  const user = await verifyAuth(request)
  if (!user) return { response: deny(401, 'Authentication required') }
  return { user }
}
