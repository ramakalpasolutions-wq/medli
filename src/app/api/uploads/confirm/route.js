// src/app/api/uploads/confirm/route.js
import { apiError } from '@/lib/utils/apiError'
import { prisma }       from '@/lib/prisma'
import { verifyAuth }   from '@/lib/middleware/auth.middleware'
import { labWorkError } from '@/lib/utils/bookingRules'
import { getPublicUrl } from '@/lib/utils/cloudflare'
import {
  canManageHospital,
  canManageLab,
  canManageDoctor,
  canManageLabBooking,
} from '@/lib/utils/entityAccess'
import { notifyLabReportReady } from '@/lib/services/notification.service'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

const ENTITY_PURPOSES = [
  'hospital_cover',  'hospital_logo',  'hospital_gallery',
  'lab_cover',       'lab_logo',       'lab_gallery',
  'doctor_avatar',
]

/**
 * Build merged images composite for hospital/lab
 */
function mergeImages(existing, patch) {
  return {
    cover:   patch.cover   !== undefined ? patch.cover   : (existing?.cover   ?? null),
    logo:    patch.logo    !== undefined ? patch.logo    : (existing?.logo    ?? null),
    gallery: patch.gallery !== undefined ? patch.gallery : (existing?.gallery ?? []),
  }
}

async function checkConfirmAccess(user, purpose, entityId, key) {
  const denied   = { ok: false, error: 'Access denied', code: 'FORBIDDEN', status: 403 }
  const badKey   = { ok: false, error: 'File key does not match this upload', code: 'VALIDATION_ERROR', status: 400 }
  const keyStr   = String(key)
  if (keyStr.includes('..')) return badKey

  switch (purpose) {
    case 'hospital_cover':
    case 'hospital_logo':
    case 'hospital_gallery':
      if (!keyStr.startsWith(`hospitals/${entityId}/`)) return badKey
      return (await canManageHospital(user, entityId)) ? { ok: true } : denied

    case 'lab_cover':
    case 'lab_logo':
    case 'lab_gallery':
      if (!keyStr.startsWith(`labs/${entityId}/`)) return badKey
      return (await canManageLab(user, entityId)) ? { ok: true } : denied

    case 'doctor_avatar':
      if (!keyStr.startsWith(`doctors/${entityId}/`)) return badKey
      return (await canManageDoctor(user, entityId)) ? { ok: true } : denied

    case 'user_avatar':
      if (!keyStr.startsWith(`users/${user.id}/`)) return badKey
      return { ok: true }

    case 'lab_report': {
      if (!entityId) {
        return { ok: false, error: 'entityId is required for purpose "lab_report"', code: 'VALIDATION_ERROR', status: 400 }
      }
      if (!keyStr.startsWith(`reports/${entityId}/`)) return badKey
      const booking = await prisma.booking.findUnique({
        where:  { id: entityId },
        select: { id: true, bookingId: true, userId: true, type: true, labId: true, status: true, paymentStatus: true },
      }).catch(() => null)
      if (!booking) return { ok: false, error: 'Booking not found', code: 'NOT_FOUND', status: 404 }
      if (!(await canManageLabBooking(user, booking))) return denied
      const blocked = labWorkError(booking)
      if (blocked) return { ok: false, error: blocked, code: 'INVALID_STATUS', status: 409 }
      return { ok: true, booking }
    }

    default:
      // Unknown purposes don't touch the database.
      return keyStr.startsWith(`uploads/${user.id}/`) ? { ok: true } : badKey
  }
}

export async function POST(request) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    const body = await request.json()
    const { key, purpose, entityId } = body

    if (!key || !purpose) {
      return errorResponse('key and purpose required', 'VALIDATION_ERROR', 400)
    }

    if (ENTITY_PURPOSES.includes(purpose) && !entityId) {
      return errorResponse(
        `entityId is required for purpose "${purpose}"`,
        'VALIDATION_ERROR',
        400,
      )
    }

    // The caller must manage the entity, and the key must be one that
    // presigned-url would have issued for that entity.
    const access = await checkConfirmAccess(user, purpose, entityId, key)
    if (!access.ok) {
      return errorResponse(access.error, access.code, access.status)
    }

    // Lab reports are private: attach to the booking, never expose a public URL.
    if (purpose === 'lab_report') {
      const booking = access.booking
      await prisma.booking.update({
        where: { id: booking.id },
        data: {
          reportR2Key: key,
          labStatus:   'report_ready',
          status:      'completed',
        },
      })

      const lab = await prisma.lab.findUnique({
        where:  { id: booking.labId },
        select: { name: true },
      })

      try {
        await notifyLabReportReady({
          userId:    booking.userId,
          bookingId: booking.bookingId,
          labName:   lab?.name || 'Lab',
        })
      } catch (notifyErr) {
        console.error('[Upload Confirm] Report notification failed:', notifyErr?.message)
      }

      return successResponse({ key, purpose }, 'Report uploaded')
    }

    // Covers, logos and avatars are replaced at the same address, so mark each
    // upload: otherwise browsers and the image resizer keep showing the old one.
    const publicUrl = purpose.endsWith('_gallery')
      ? getPublicUrl(key)
      : `${getPublicUrl(key)}?v=${Date.now()}`

    switch (purpose) {

      /* ───── HOSPITAL ───── */
      case 'hospital_cover': {
        const hosp = await prisma.hospital.findUnique({
          where:  { id: entityId },
          select: { images: true },
        })
        await prisma.hospital.update({
          where: { id: entityId },
          data:  { images: mergeImages(hosp?.images, { cover: publicUrl }) },
        })
        break
      }

      case 'hospital_logo': {
        const hosp = await prisma.hospital.findUnique({
          where:  { id: entityId },
          select: { images: true },
        })
        await prisma.hospital.update({
          where: { id: entityId },
          data:  { images: mergeImages(hosp?.images, { logo: publicUrl }) },
        })
        break
      }

      case 'hospital_gallery': {
        const hosp = await prisma.hospital.findUnique({
          where:  { id: entityId },
          select: { images: true },
        })
        const gallery = [...(hosp?.images?.gallery || []), publicUrl]
        await prisma.hospital.update({
          where: { id: entityId },
          data:  { images: mergeImages(hosp?.images, { gallery }) },
        })
        break
      }

      /* ───── LAB ───── */
      case 'lab_cover': {
        const lab = await prisma.lab.findUnique({
          where:  { id: entityId },
          select: { images: true },
        })
        await prisma.lab.update({
          where: { id: entityId },
          data:  { images: mergeImages(lab?.images, { cover: publicUrl }) },
        })
        break
      }

      case 'lab_logo': {
        const lab = await prisma.lab.findUnique({
          where:  { id: entityId },
          select: { images: true },
        })
        await prisma.lab.update({
          where: { id: entityId },
          data:  { images: mergeImages(lab?.images, { logo: publicUrl }) },
        })
        break
      }

      case 'lab_gallery': {
        const lab = await prisma.lab.findUnique({
          where:  { id: entityId },
          select: { images: true },
        })
        const gallery = [...(lab?.images?.gallery || []), publicUrl]
        await prisma.lab.update({
          where: { id: entityId },
          data:  { images: mergeImages(lab?.images, { gallery }) },
        })
        break
      }

      /* ───── DOCTOR & USER (flat field) ───── */
      case 'doctor_avatar':
        await prisma.doctor.update({
          where: { id: entityId },
          data:  { avatar: publicUrl },
        })
        break

      case 'user_avatar':
        await prisma.user.update({
          where: { id: user.id },
          data:  { avatar: publicUrl },
        })
        break

      default:
        break
    }

    return successResponse({ key, publicUrl, purpose }, 'Upload confirmed')
  } catch (err) {
    console.error('[Upload Confirm]', err)
    return apiError(err, 'Failed to confirm upload')
  }
}