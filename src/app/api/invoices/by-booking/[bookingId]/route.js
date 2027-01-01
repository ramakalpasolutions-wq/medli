import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { canViewEntityRecord } from '@/lib/utils/entityAccess'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

export async function GET(request, { params }) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)

    // ✅ Fix 1: await params before destructuring (Next.js 15)
    const { bookingId } = await params

    // ✅ Fix 2: use destructured bookingId, not params.bookingId
    const invoice = await prisma.invoice.findFirst({
      where: { bookingId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        invoiceNumber: true,
        userId: true,
        entityType: true,
        entityId: true,
        totalAmount: true,
        type: true,
        createdAt: true,
      },
    })

    // ✅ Fix 3: use errorResponse instead of NextResponse (not imported)
    if (!invoice) {
      return errorResponse('The invoice is ready once the payment is complete', 'NOT_FOUND', 404)
    }

    if (invoice.userId !== user.id && !(await canViewEntityRecord(user, invoice))) {
      return errorResponse('Access denied', 403)
    }

    const booking = await prisma.booking.findUnique({ where: { id: bookingId }, select: { paymentStatus: true } })
    if (['pending', 'failed'].includes(booking?.paymentStatus)) {
      return errorResponse('The invoice is ready once the payment is complete', 'NOT_PAID', 404)
    }

    return successResponse(invoice)
  } catch (err) {
    console.error('[Invoice by-booking GET]', err)
    return apiError(err, 'Failed to fetch invoice')
  }
}