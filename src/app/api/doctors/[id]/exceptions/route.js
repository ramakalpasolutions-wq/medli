import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { cache } from '@/lib/cache'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

export async function POST(request, { params }) {
  try {
    const { id } = await params
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    checkRole(user, 'super_admin', 'hospital_admin', 'doctor')

    const doctor = await prisma.doctor.findUnique({ where: { id } })
    if (!doctor) {
      return errorResponse('Doctor not found', 'NOT_FOUND', 404)
    }

    if (user.role === 'doctor' && doctor.userId !== user.id) {
      return errorResponse('Access denied', 'FORBIDDEN', 403)
    }

    if (user.role === 'hospital_admin') {
      const hospital = await prisma.hospital.findUnique({ where: { id: doctor.hospitalId } })
      if (!hospital || hospital.adminUserId !== user.id) {
        return errorResponse('Access denied', 'FORBIDDEN', 403)
      }
    }

    const body = await request.json()
    const { date, available, reason } = body

    if (!date) {
      return errorResponse('Date is required', 'VALIDATION_ERROR', 400)
    }

    const exceptionDate = new Date(date)
    if (Number.isNaN(exceptionDate.getTime())) {
      return errorResponse('Date is not valid', 'VALIDATION_ERROR', 400)
    }
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
    if (exceptionDate.toISOString().split('T')[0] < today) {
      return errorResponse('Leave cannot be added for a past date', 'VALIDATION_ERROR', 400)
    }

    const exceptions = [
      ...(doctor.exceptions || []),
      {
        date: exceptionDate,
        available: available ?? false,
        reason: reason || null,
      },
    ]

    const updated = await prisma.doctor.update({
      where: { id },
      data: { exceptions },
    })

    // Invalidate slot cache for that date
    const dateStr = exceptionDate.toISOString().split('T')[0]
    await cache.del(`slots:${id}:${dateStr}`)

    return successResponse(updated, 'Exception added')
  } catch (err) {
    console.error('[Doctor Exception POST]', err.message)
    return apiError(err, 'Failed to add exception')
  }
}