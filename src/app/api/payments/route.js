import { apiError } from '@/lib/utils/apiError'
import { prisma }     from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { getRegionScope, bookingsInScope } from '@/lib/utils/regionScope'
import { checkRole }  from '@/lib/middleware/rbac.middleware'
import {
  getPaginationParams,
  buildPaginationMeta,
} from '@/lib/utils/helpers'
import {
  errorResponse,
  handleOptions,
  paginatedResponse,
} from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function GET(request) {
  return verifyAuth(request, async (req, user) => {
    try {
      checkRole(user, 'super_admin', 'regional_manager')

      const { searchParams } = new URL(request.url)
      const status   = searchParams.get('status')   || ''
      const dateFrom = searchParams.get('dateFrom')  || ''
      const dateTo   = searchParams.get('dateTo')    || ''

      const { page, limit, skip, take } = getPaginationParams(
        searchParams.get('page'),
        searchParams.get('limit'),
      )

      const where = {}
      if (status) where.status = status
      if (dateFrom || dateTo) {
        where.createdAt = {}
        if (dateFrom) where.createdAt.gte = new Date(`${dateFrom}T00:00:00.000+05:30`)
        if (dateTo) {
          where.createdAt.lte = new Date(`${dateTo}T23:59:59.999+05:30`)
        }
      }

      const scope = await getRegionScope(user)
      if (scope) {
        const own = await prisma.booking.findMany({ where: bookingsInScope(scope), select: { id: true } })
        where.bookingId = { in: own.map((b) => b.id) }
      }

      const [payments, total] = await Promise.all([
        prisma.payment.findMany({
          where,
          skip,
          take,
          orderBy: { createdAt: 'desc' },
        }),
        prisma.payment.count({ where }),
      ])

      return paginatedResponse(
        payments,
        buildPaginationMeta(total, page, limit),
        'payments',
      )

    } catch (error) {
      console.error('[GET /api/payments]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}