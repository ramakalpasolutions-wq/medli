import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { getRegionScope, isInScope } from '@/lib/utils/regionScope'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import { retryRefund } from '@/lib/services/refund.service'
import {
  successResponse,
  errorResponse,
  handleOptions,
} from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

export async function GET(request, { params }) {
  return verifyAuth(request, async (req, user) => {
    try {
      const { id } = await params

      const refund = await prisma.refund.findUnique({
        where: { id },
      })

      if (!refund) {
        return errorResponse('Refund not found', 404)
      }

      if (user.role === 'user') {
        if (refund.userId !== user.userId) {
          return errorResponse('Access denied', 403)
        }
      } else {
        checkRole(user, 'super_admin', 'regional_manager')
        const scope = await getRegionScope(user)
        if (scope) {
          const booking = await prisma.booking.findUnique({
            where:  { id: refund.bookingId },
            select: { hospitalId: true, labId: true },
          })
          if (!isInScope(scope, booking || {})) return errorResponse('Access denied', 'FORBIDDEN', 403)
        }
      }

      return successResponse(refund)
    } catch (error) {

      console.error('[GET /api/refunds/:id]', error)
      return apiError(error, 'Failed to fetch refund')
    }
  })
}

export async function POST(request, { params }) {
  return verifyAuth(request, async (req, user) => {
    try {
      checkRole(user, 'super_admin')

      const { id } = await params

      const refund = await prisma.refund.findUnique({
        where: { id },
      })

      if (!refund) {
        return errorResponse('Refund not found', 404)
      }

      // Pays the amount fixed at cancellation, and first checks whether the
      // earlier attempt went through after all.
      const retried = await retryRefund({ refundId: id, initiatedBy: user.userId })

      return successResponse(retried, 'Refund retried')
    } catch (error) {
      if (error.message?.includes('Access denied')) {
        return errorResponse(error.message, 403)
      }

      console.error('[POST /api/refunds/:id]', error)
      return error.name === 'HttpError'
        ? apiError(error)
        : errorResponse(error.message || 'Refund retry failed', 'REFUND_ERROR', 502)
    }
  })
}