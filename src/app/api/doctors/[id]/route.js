import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import { canManageDoctor } from '@/lib/utils/entityAccess'
import { publicDoctor } from '@/lib/utils/publicFields'
import { getRegionScope, isInScope } from '@/lib/utils/regionScope'
import { readDoctorInput } from '@/lib/utils/doctorInput'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

export async function GET(request, { params }) {
  try {
    const { id } = await params
    const doctor = await prisma.doctor.findUnique({ where: { id } })

    if (!doctor) {
      return errorResponse('Doctor not found', 'NOT_FOUND', 404)
    }

    const user = await verifyAuth(request)
    const canSee =
      (await canManageDoctor(user, id)) ||
      (user?.role === 'regional_manager' && isInScope(await getRegionScope(user), doctor))
    return successResponse(canSee ? doctor : publicDoctor(doctor))
  } catch (err) {
    console.error('[Doctor GET]', err.message)
    return apiError(err, 'Failed to fetch doctor')
  }
}

export async function PUT(request, { params }) {
  try {
    const { id } = await params
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    checkRole(user, 'super_admin', 'hospital_admin', 'doctor')

    const doctor = await prisma.doctor.findUnique({ where: { id } })
    if (!doctor) {
      return errorResponse('Doctor not found', 'NOT_FOUND', 404)
    }

    // A doctor may edit their own profile, but not fees or consultation
    // types (those are the hospital's call).
    const isSelf = user.role === 'doctor'
    if (isSelf && doctor.userId !== user.id) {
      return errorResponse('Access denied', 'FORBIDDEN', 403)
    }

    if (user.role === 'hospital_admin') {
      const hospital = await prisma.hospital.findUnique({ where: { id: doctor.hospitalId } })
      if (!hospital || hospital.adminUserId !== user.id) {
        return errorResponse('Access denied', 'FORBIDDEN', 403)
      }
    }

    const body = await request.json()
    const { consultationFee, consultationTypes, ...updateData } = readDoctorInput(body)

    if (body.avatar !== undefined) updateData.avatar = body.avatar
    if (!isSelf && consultationFee !== undefined) updateData.consultationFee = consultationFee
    if (!isSelf && consultationTypes !== undefined) updateData.consultationTypes = consultationTypes

    const updated = await prisma.doctor.update({
      where: { id },
      data: updateData,
    })

    return successResponse(updated, 'Doctor updated')
  } catch (err) {
    console.error('[Doctor PUT]', err.message)
    return apiError(err, 'Failed to update doctor')
  }
}