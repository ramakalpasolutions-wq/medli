// src/lib/utils/entityAccess.js
//
// Who may change a hospital, lab, doctor or lab booking.
// Used by the upload, file-delete and report routes.

import { prisma } from '../prisma.js'
import { getRegionScope, bookingsInScope, isInScope } from './regionScope.js'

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

// Who may open another person's account details: people who actually deal
// with them. Hospital → own doctors and own patients, lab → own patients,
// regional manager → staff and patients of their region.
export async function canViewUser(user, targetId) {
  if (!user || !targetId) return false
  if (user.role === 'super_admin' || uid(user) === targetId) return true

  const hasBooking = async (where) =>
    Boolean(await prisma.booking.findFirst({ where: { userId: targetId, ...where }, select: { id: true } }))

  if (user.role === 'hospital_admin') {
    const hospital = await prisma.hospital.findFirst({ where: { adminUserId: uid(user) }, select: { id: true } })
    if (!hospital) return false
    const doctor = await prisma.doctor.findFirst({
      where:  { userId: targetId, hospitalId: hospital.id },
      select: { id: true },
    })
    return Boolean(doctor) || hasBooking({ hospitalId: hospital.id })
  }

  if (user.role === 'lab_admin') {
    const lab = await prisma.lab.findFirst({ where: { adminUserId: uid(user) }, select: { id: true } })
    return Boolean(lab) && hasBooking({ labId: lab.id })
  }

  if (user.role === 'regional_manager') {
    const scope = await getRegionScope(user)
    if (!scope.hospitalIds.length && !scope.labIds.length) return false
    const [hospital, lab, doctor] = await Promise.all([
      prisma.hospital.findFirst({ where: { adminUserId: targetId, id: { in: scope.hospitalIds } }, select: { id: true } }),
      prisma.lab.findFirst({ where: { adminUserId: targetId, id: { in: scope.labIds } }, select: { id: true } }),
      prisma.doctor.findFirst({ where: { userId: targetId, hospitalId: { in: scope.hospitalIds } }, select: { id: true } }),
    ])
    return Boolean(hospital || lab || doctor) || hasBooking(bookingsInScope(scope))
  }

  return false
}

// Invoices and settlements carry entityType + entityId. The patient's own
// invoice is checked by the caller.
export async function canViewEntityRecord(user, record) {
  if (!user || !record?.entityId) return user?.role === 'super_admin'
  if (user.role === 'super_admin') return true
  if (user.role === 'hospital_admin') return record.entityType === 'hospital' && canManageHospital(user, record.entityId)
  if (user.role === 'lab_admin') return record.entityType === 'lab' && canManageLab(user, record.entityId)
  if (user.role === 'regional_manager') return isInScope(await getRegionScope(user), record)
  return false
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
