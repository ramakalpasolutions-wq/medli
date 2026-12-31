import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { canManageDoctor } from '@/lib/utils/entityAccess'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

export async function GET(request, context) {
  try {
    const authUser = await verifyAuth(request)
    if (!authUser) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    checkRole(authUser, 'doctor', 'hospital_admin', 'super_admin')

    const { userId } = await context.params


    if (authUser.role === 'doctor' && authUser.id !== userId) {
      return errorResponse('Access denied', 'FORBIDDEN', 403)
    }

    const doctor = await prisma.doctor.findFirst({
      where: { userId },
      select: {
        id: true,
        userId: true,
        hospitalId: true,
        name: true,
        consultationTypes: true,
        availability: true,
        exceptions: true,
      },
    })


    if (!doctor) {
      return errorResponse('Doctor not found', 'NOT_FOUND', 404)
    }
    if (!(await canManageDoctor(authUser, doctor.id))) {
      return errorResponse('Access denied', 'FORBIDDEN', 403)
    }

    return successResponse(doctor, 'Doctor fetched')
  } catch (err) {
    console.error('[Doctor By User][GET]', err)
    return apiError(err, 'Failed to fetch doctor')
  }
}