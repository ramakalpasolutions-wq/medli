import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { canSeePlacePrivate, publicDoctor } from '@/lib/utils/publicFields'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

export async function GET(request, { params }) {
  try {
    const { id } = await params

    const hospital = await prisma.hospital.findUnique({ where: { id }, select: { id: true, adminUserId: true } })
    if (!hospital) {
      return errorResponse('Hospital not found', 'NOT_FOUND', 404)
    }

    const doctors = await prisma.doctor.findMany({
      where: { hospitalId: id, isActive: true },
      orderBy: { name: 'asc' },
    })

    const canSee = await canSeePlacePrivate(await verifyAuth(request), 'hospital', hospital)
    return successResponse(canSee ? doctors : doctors.map(publicDoctor))
  } catch (err) {
    console.error('[Hospital Doctors]', err.message)
    return apiError(err, 'Failed to fetch doctors')
  }
}