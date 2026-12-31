import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { canManageHospital, canManageLab } from '@/lib/utils/entityAccess'
import { getPaginationParams } from '@/lib/utils/helpers'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function GET(request, { params }) {
  try {
    const user = await verifyAuth(request)
    const { entityType, entityId } = await params

    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)

    // Super admin, the user themself, or the admin of that hospital/lab.
    const allowed =
      user.role === 'super_admin' ||
      user.id === entityId ||
      (entityType === 'hospital' && (await canManageHospital(user, entityId))) ||
      (entityType === 'lab' && (await canManageLab(user, entityId)))
    if (!allowed)
      return errorResponse('Access denied', 'FORBIDDEN', 403)

    const { searchParams } = new URL(request.url)
    const { skip, take, page, limit } = getPaginationParams(
      searchParams.get('page'), searchParams.get('limit')
    )

    const category = searchParams.get('category')
    const type = searchParams.get('type')
    const where = { entityType, entityId }
    if (category) where.category = category
    if (type) where.type = type

    const [entries, total] = await Promise.all([
      prisma.ledger.findMany({ where, skip, take, orderBy: { createdAt: 'desc' } }),
      prisma.ledger.count({ where }),
    ])

    return successResponse({
      entries,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    })
  } catch (err) {
    console.error('[Ledger GET]', err.message)
    return apiError(err, 'Failed to fetch ledger')
  }
}