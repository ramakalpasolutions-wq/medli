import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

// Before this day the reply box was labelled "internal notes", so what was
// written then stays with the MEDLI team.
const REPLIES_SINCE = new Date('2027-01-01T00:00:00+05:30')

/** The signed-in person's own support requests, with MEDLI's replies. */
export async function GET(request) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)

    const tickets = await prisma.supportTicket.findMany({
      where:   { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take:    20,
    })
    return successResponse(
      tickets.map(({ id, subject, message, status, adminNotes, createdAt, updatedAt }) => ({
        id, subject, message, status, createdAt, updatedAt,
        reply: updatedAt >= REPLIES_SINCE ? adminNotes || null : null,
      }))
    )
  } catch (error) {
    console.error('[GET /api/support/mine]', error?.message)
    return apiError(error, 'Could not load your requests')
  }
}
