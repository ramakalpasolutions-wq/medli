import { apiError } from '@/lib/utils/apiError'
import { prisma }         from '@/lib/prisma'
import { canViewEntityRecord } from '@/lib/utils/entityAccess'
import { getTransferInstructions } from '@/lib/services/settlement.service'
import { verifyAuth }     from '@/lib/middleware/auth.middleware'
import { checkRole }      from '@/lib/middleware/rbac.middleware'
import { logAdminAction } from '@/lib/middleware/audit.middleware'
import {
  successResponse,
  errorResponse,
  handleOptions,
} from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function GET(request, { params }) {
  return verifyAuth(request, async (req, user) => {
    try {
      const { id } = await params

      const settlement = await prisma.settlement.findUnique({
        where: { id },
      })

      if (!settlement) {
        return errorResponse('Settlement not found', 404)
      }

      if (!(await canViewEntityRecord(user, settlement))) {
        return errorResponse('Access denied', 'FORBIDDEN', 403)
      }

      // The person making the transfer needs the full account number.
      const transferInstructions =
        user.role === 'super_admin' && settlement.status !== 'completed'
          ? await getTransferInstructions(settlement)
          : undefined

      return successResponse({ ...settlement, ...(transferInstructions && { transferInstructions }) })

    } catch (error) {
      console.error('[GET /api/settlements/[id]]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}

export async function PATCH(request, { params }) {
  return verifyAuth(request, async (req, user) => {
    try {
      checkRole(user, 'super_admin')

      const { id }  = await params
      const body    = await request.json()

      const settlement = await prisma.settlement.findUnique({
        where: { id },
      })

      if (!settlement) {
        return errorResponse('Settlement not found', 404)
      }

      // Only allow updating non-final settlements
      if (['completed', 'failed'].includes(settlement.status)) {
        return errorResponse(
          `Cannot update a ${settlement.status} settlement`,
          400
        )
      }

      const updated = await prisma.settlement.update({
        where: { id },
        data: {
          notes:        body.notes        || undefined,
          utrNumber:    body.utrNumber    || undefined,
          bankName:     body.bankName     || undefined,
          transferMode: body.transferMode || undefined,
        },
      })

      logAdminAction(
        request,
        user,
        'UPDATE_SETTLEMENT',
        'Settlement',
        id,
        { changes: body }
      ).catch(() => null)

      return successResponse(updated, 'Settlement updated')

    } catch (error) {
      console.error('[PATCH /api/settlements/[id]]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}