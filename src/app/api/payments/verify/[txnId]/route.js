import { apiError } from '@/lib/utils/apiError'
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import { errorResponse, handleOptions } from '@/lib/utils/apiResponse'
import { POST as verifyCashfreeOrder } from '../route'

export const dynamic = 'force-dynamic'

export function OPTIONS() {
  return handleOptions()
}

/**
 * GET /api/payments/verify/[txnId] — super admin "re-check with Cashfree".
 *
 * `txnId` may be our payment id, the Cashfree order id or the Cashfree
 * payment id. The payment's Cashfree order is then re-checked through the
 * same POST /api/payments/verify flow patients use after checkout: it asks
 * Cashfree for the order, updates the payment and confirms the booking (with
 * the slot guard and notifications) if it was paid.
 */
export async function GET(request, context) {
  return verifyAuth(request, async (req, user) => {
    try {
      checkRole(user, 'super_admin')

      const { txnId } = await context.params
      if (!txnId) return errorResponse('Payment or order id is required', 'VALIDATION_ERROR', 400)

      const or = [{ cashfreeOrderId: txnId }, { cashfreePaymentId: txnId }]
      if (/^[a-f0-9]{24}$/i.test(txnId)) or.push({ id: txnId })

      const payment = await prisma.payment.findFirst({
        where: { OR: or },
        select: { id: true, cashfreeOrderId: true },
        orderBy: { createdAt: 'desc' },
      })

      if (!payment) return errorResponse('Payment not found', 'NOT_FOUND', 404)
      if (!payment.cashfreeOrderId) {
        return errorResponse('This payment has no Cashfree order to check', 'NO_CASHFREE_ORDER', 400)
      }

      // NextRequest (not Request): the auth middleware reads request.cookies.
      // Same headers / cookies, so the POST handler sees this super admin.
      const headers = new Headers(request.headers)
      headers.set('Content-Type', 'application/json')
      return verifyCashfreeOrder(
        new NextRequest(new URL('/api/payments/verify', request.url), {
          method: 'POST',
          headers,
          body: JSON.stringify({ orderId: payment.cashfreeOrderId }),
        }),
      )
    } catch (error) {
      if (error.message?.includes('Access denied')) {
        return errorResponse('Access denied', 'FORBIDDEN', 403)
      }
      console.error('[GET /api/payments/verify]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}
