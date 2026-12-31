import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import {
  successResponse,
  errorResponse,
  handleOptions,
  paginatedResponse,
} from '@/lib/utils/apiResponse'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { getRegionScope } from '@/lib/utils/regionScope'
import { readDoctorInput } from '@/lib/utils/doctorInput'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import { logAdminAction } from '@/lib/middleware/audit.middleware'
import {
  getPaginationParams,
  buildPaginationMeta,
  escapeSearch,
} from '@/lib/utils/helpers'

export function OPTIONS() {
  return handleOptions()
}

/* ─── GET /api/doctors — Public listings and admin doctor management ─── */
export async function GET(request) {
  // Doctor listings are shown before sign-in. Admin users retain the full
  // management view; regular users and guests only receive bookable doctors.
  const user = await verifyAuth(request)
  const adminRoles = ['super_admin', 'regional_manager', 'hospital_admin']
  const isAdmin = adminRoles.includes(user?.role)
  if (user && !isAdmin && user.role !== 'user') {
    return errorResponse('Access denied. Doctor listings are unavailable for this role', 403)
  }

  try {
    const { searchParams } = new URL(request.url)
    const search     = searchParams.get('search') || ''
    const hospitalId = searchParams.get('hospitalId')
    const isVerified = searchParams.get('isVerified')
    const isActive   = searchParams.get('isActive')

    const { page, limit, skip, take } = getPaginationParams(
      searchParams.get('page'),
      searchParams.get('limit')
    )

    const where = {}

    if (search) {
      where.OR = [
        { name: { contains: escapeSearch(search), mode: 'insensitive' } },
      ]
    }

    if (hospitalId) {
      where.hospitalId = hospitalId
    }

    if (!isAdmin) {
      where.isVerified = true
      where.isActive = true

      const hospitals = await prisma.hospital.findMany({
        where: {
          isApproved: true,
          isActive: true,
          ...(hospitalId ? { id: hospitalId } : {}),
        },
        select: { id: true },
      })
      const visibleHospitalIds = hospitals.map((hospital) => hospital.id)
      if (hospitalId && visibleHospitalIds.length === 0) {
        return paginatedResponse([], buildPaginationMeta(0, page, limit), 'doctors')
      }
      where.hospitalId = { in: visibleHospitalIds }
    }

    const scope = await getRegionScope(user)
    if (scope) {
      where.hospitalId = hospitalId
        ? { in: scope.hospitalIds.filter((id) => id === hospitalId) }
        : { in: scope.hospitalIds }
    }

    // Hospital admins can only see doctors from their own hospital
    if (user?.role === 'hospital_admin') {
      const hospital = await prisma.hospital.findFirst({
        where: { adminUserId: user.id },
        select: { id: true },
      })
      if (!hospital) {
        return paginatedResponse([], buildPaginationMeta(0, page, limit), 'doctors')
      }
      where.hospitalId = hospital.id
    }

    if (isAdmin && (isVerified === 'true' || isVerified === 'false')) {
      where.isVerified = isVerified === 'true'
    }
    if (isAdmin && (isActive === 'true' || isActive === 'false')) {
      where.isActive = isActive === 'true'
    }

    const [doctors, total] = await Promise.all([
      prisma.doctor.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          specialization: true,
          qualifications: true,
          experience: true,
          avatar: true,
          consultationFee: true,
          consultationTypes: true,
          isVerified: true,
          isActive: true,
          rating: true,
          hospitalId: true,
          ...(isAdmin ? { userId: true } : {}),
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.doctor.count({ where }),
    ])

    return paginatedResponse(
      doctors,
      buildPaginationMeta(total, page, limit),
      'doctors'
    )
  } catch (error) {
    console.error('[GET /api/doctors]', error)
    return apiError(error, 'Failed to fetch doctors')
  }
}

/* ─── POST /api/doctors — Create doctor (Auto-Verified) ──────────────── */
export async function POST(request) {
  return verifyAuth(request, async (req, user) => {
    try {
      checkRole(user, 'super_admin', 'hospital_admin')

      const body = await request.json()
      const { hospitalId, userId } = body
      const fields = readDoctorInput(
        { specialization: [], qualifications: [], experience: 0, consultationTypes: ['offline'], consultationFee: {}, ...body },
        { adding: true }
      )

      if (!hospitalId)   return errorResponse('hospitalId is required', 400)

      const hospital = await prisma.hospital.findUnique({
        where: { id: hospitalId },
        select: { id: true, adminUserId: true },
      })
      if (!hospital) return errorResponse('Hospital not found', 404)

      if (user.role === 'hospital_admin' && hospital.adminUserId !== user.id) {
        return errorResponse('You can only add doctors to your own hospital', 403)
      }

      if (userId) {
        const existingUser = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, role: true },
        })
        if (!existingUser) return errorResponse('Linked user not found', 404)
        // Only an unused doctor login can be attached, never a patient's or
        // another admin's account.
        if (existingUser.role !== 'doctor') {
          return errorResponse('This account is not a doctor login', 'INVALID_USER', 409)
        }
        const linked = await prisma.doctor.findFirst({ where: { userId }, select: { id: true } })
        if (linked) return errorResponse('This login already belongs to another doctor', 'DUPLICATE', 409)
      }

      const doctor = await prisma.doctor.create({
        data: {
          hospitalId,
          userId: userId || null,
          ...fields,
          availability: [],
          exceptions: [],
          isVerified: true, // ✅ Auto-verified
          isActive: true,
        },
      })

      logAdminAction(
        request, user, 'DOCTOR_CREATED', 'Doctor', doctor.id,
        { hospitalId, userId: userId || null, name: fields.name }
      ).catch((e) => console.warn('[audit]', e?.message))

      return successResponse(doctor, 'Doctor created successfully', 201)
    } catch (error) {
      console.error('[POST /api/doctors]', error)
      return apiError(error, 'Failed to create doctor')
    }
  })
}
