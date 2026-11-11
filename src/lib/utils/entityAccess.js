// src/lib/utils/entityAccess.js
//
// Who may change a hospital, lab, doctor or lab booking.
// Used by the upload, file-delete and report routes.

import { prisma } from '../prisma.js'

function uid(user) {
  return user?.userId || user?.id || null
}

export async function canManageHospital(user, hospitalId) {
  if (!user || !hospitalId) return false
  if (user.role === 'super_admin') return true
  if (user.role !== 'hospital_admin') return false

  const hospital = await prisma.hospital.findFirst({
    where:  { id: String(hospitalId), adminUserId: uid(user) },
    select: { id: true },
  }).catch(() => null)

  return Boolean(hospital)
}

export async function canManageLab(user, labId) {
  if (!user || !labId) return false
  if (user.role === 'super_admin') return true
  if (user.role !== 'lab_admin') return false

  const lab = await prisma.lab.findFirst({
    where:  { id: String(labId), adminUserId: uid(user) },
    select: { id: true },
  }).catch(() => null)

  return Boolean(lab)
}

// A doctor can manage their own profile; a hospital admin can manage
// doctors at their hospital.
export async function canManageDoctor(user, doctorId) {
  if (!user || !doctorId) return false
  if (user.role === 'super_admin') return true

  const doctor = await prisma.doctor.findUnique({
    where:  { id: String(doctorId) },
    select: { userId: true, hospitalId: true },
  }).catch(() => null)

  if (!doctor) return false
  if (user.role === 'doctor') return doctor.userId === uid(user)
  if (user.role === 'hospital_admin') return canManageHospital(user, doctor.hospitalId)
  return false
}

// Lab staff may manage a lab booking only if it belongs to their lab.
export async function canManageLabBooking(user, booking) {
  if (!user || !booking) return false
  if (user.role === 'super_admin') return true
  if (booking.type !== 'lab' || !booking.labId) return false
  return canManageLab(user, booking.labId)
}

// Can this user delete the R2 object at `key`?
// Keys follow R2Keys in cloudflare.js: hospitals/<id>/..., labs/<id>/...,
// doctors/<id>/..., users/<id>/..., reports/<bookingId>/..., uploads/<userId>/...
export async function canDeleteKey(user, key) {
  if (!user || typeof key !== 'string') return false
  if (key.includes('..') || key.startsWith('/')) return false
  if (user.role === 'super_admin') return true

  const [prefix, id] = key.split('/')
  if (!id) return false

  switch (prefix) {
    case 'hospitals': return canManageHospital(user, id)
    case 'labs':      return canManageLab(user, id)
    case 'doctors':   return canManageDoctor(user, id)
    case 'users':
    case 'uploads':   return id === uid(user)
    case 'reports': {
      const booking = await prisma.booking.findUnique({
        where:  { id },
        select: { type: true, labId: true },
      }).catch(() => null)
      return canManageLabBooking(user, booking)
    }
    default:
      return false
  }
}
