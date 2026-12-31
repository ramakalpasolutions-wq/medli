import { prisma } from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { canViewEntityRecord } from '@/lib/utils/entityAccess'
import { bookingIdsInOpenSettlements } from '@/lib/services/settlement.service'
import { computePayout, PAYABLE_BOOKING_WHERE, PAYOUT_BOOKING_SELECT } from '@/lib/utils/payout'
import { apiError } from '@/lib/utils/apiError'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

// GET /api/labs/[id]/settlement-summary — what this lab is owed now.
export async function GET(request, { params }) {
  try {
    const { id } = await params
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)

    const lab = await prisma.lab.findUnique({ where: { id }, select: { id: true } })
    if (!lab) return errorResponse('Lab not found', 'NOT_FOUND', 404)

    if (!(await canViewEntityRecord(user, { entityType: 'lab', entityId: id }))) {
      return errorResponse('Access denied', 'FORBIDDEN', 403)
    }

    const [rows, taken] = await Promise.all([
      prisma.booking.findMany({
        where:  { ...PAYABLE_BOOKING_WHERE, labId: id },
        select: PAYOUT_BOOKING_SELECT,
      }),
      bookingIdsInOpenSettlements({ entityType: 'lab', entityId: id }),
    ])
    const bookings = rows.filter((b) => !taken.has(b.id))
    const payout = computePayout(bookings)

    return successResponse({
      ...payout,
      // Older names used by the website.
      totalPlatformFee:    payout.platformFee,
      totalGst:            payout.gst,
      totalCouponAbsorbed: payout.couponAbsorbed,
      bookings,
    })
  } catch (err) {
    console.error('[Lab Settlement Summary]', err)
    return apiError(err, 'Failed to fetch settlement summary')
  }
}
