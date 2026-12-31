// src/app/api/uploads/presigned-url/route.js
import { apiError } from '@/lib/utils/apiError'
import { prisma }                from '@/lib/prisma'
import { verifyAuth }            from '@/lib/middleware/auth.middleware'
import { getPresignedUploadUrl, R2Keys } from '@/lib/utils/cloudflare'
import {
  canManageHospital,
  canManageLab,
  canManageDoctor,
  canManageLabBooking,
} from '@/lib/utils/entityAccess'
import { labWorkError } from '@/lib/utils/bookingRules'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'
import crypto from 'crypto'

const ALLOWED_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]

export function OPTIONS() { return handleOptions() }

export async function GET(request) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)

    const { searchParams } = new URL(request.url)

    const fileType = searchParams.get('fileType')
    const purpose  = searchParams.get('purpose')
    const entityId = searchParams.get('entityId')

    if (!fileType || !purpose) {
      return errorResponse('fileType and purpose required', 'VALIDATION_ERROR', 400)
    }
    if (!ALLOWED_TYPES.includes(fileType)) {
      return errorResponse('File type not allowed', 'VALIDATION_ERROR', 400)
    }

    const forbidden = () => errorResponse('Access denied', 'FORBIDDEN', 403)
    const needsId   = () => errorResponse(`entityId is required for purpose "${purpose}"`, 'VALIDATION_ERROR', 400)

    const filename = crypto.randomUUID()
    let key = ''

    switch (purpose) {
      case 'hospital_cover':
      case 'hospital_logo':
      case 'hospital_gallery':
        if (!entityId) return needsId()
        if (!(await canManageHospital(user, entityId))) return forbidden()
        key = purpose === 'hospital_cover'  ? R2Keys.hospitalCover(entityId)
            : purpose === 'hospital_logo'   ? R2Keys.hospitalLogo(entityId)
            :                                 R2Keys.hospitalGallery(entityId, filename)
        break

      case 'lab_cover':
      case 'lab_logo':
      case 'lab_gallery':
        if (!entityId) return needsId()
        if (!(await canManageLab(user, entityId))) return forbidden()
        key = purpose === 'lab_cover' ? R2Keys.labCover(entityId)
            : purpose === 'lab_logo'  ? R2Keys.labLogo(entityId)
            :                           R2Keys.labGallery(entityId, filename)
        break

      case 'doctor_avatar':
        if (!entityId) return needsId()
        if (!(await canManageDoctor(user, entityId))) return forbidden()
        key = R2Keys.doctorAvatar(entityId)
        break

      case 'lab_report': {
        if (!entityId) return needsId()
        if (fileType !== 'application/pdf') {
          return errorResponse('Lab reports must be PDF files', 'VALIDATION_ERROR', 400)
        }
        const booking = await prisma.booking.findUnique({
          where:  { id: entityId },
          select: { id: true, type: true, labId: true, status: true, paymentStatus: true },
        }).catch(() => null)
        if (!booking) return errorResponse('Booking not found', 'NOT_FOUND', 404)
        if (!(await canManageLabBooking(user, booking))) return forbidden()
        const blocked = labWorkError(booking)
        if (blocked) return errorResponse(blocked, 'INVALID_STATUS', 409)
        key = R2Keys.labReport(booking.id, `report-${filename}.pdf`)
        break
      }

      case 'user_avatar':
        key = R2Keys.userAvatar(user.id)
        break

      default:
        key = `uploads/${user.id}/${filename}`
    }

    const result = await getPresignedUploadUrl({
      key,
      contentType: fileType,
      expiresIn:   300,
    })

    return successResponse(result, 'Presigned URL generated')
  } catch (err) {
    console.error('[Presigned URL]', err.message)
    return apiError(err, 'Failed to generate presigned URL')
  }
}
