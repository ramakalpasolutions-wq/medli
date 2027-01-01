import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { cache } from '@/lib/cache'
import { ensureMeetLink } from '@/lib/services/meet-link.service'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { canManageDoctor } from '@/lib/utils/entityAccess'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function GET(request, { params }) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    const { id } = await params

    const booking = await prisma.booking.findUnique({
      where: { id },
      select: { id: true, userId: true, doctorId: true, meetLink: true, type: true, status: true },
    })

    if (!booking) return errorResponse('Booking not found', 'NOT_FOUND', 404)
    // Patient, super admin, or the doctor (or their hospital admin) on this booking.
    const allowed =
      booking.userId === user.id ||
      user.role === 'super_admin' ||
      (booking.doctorId && (await canManageDoctor(user, booking.doctorId)))
    if (!allowed)
      return errorResponse('Access denied', 'FORBIDDEN', 403)
    if (booking.type !== 'online')
      return errorResponse('Not an online consultation', 'INVALID_TYPE', 400)
    if (booking.status !== 'confirmed')
      return errorResponse('This booking is not confirmed', 'INVALID_STATUS', 400)
    if (booking.meetLink) return successResponse({ meetLink: booking.meetLink })

    // None yet (Google was down when it was paid): make it now. After a failure
    // wait a little, so open pages don't keep asking Google.
    const pause = `meet:pause:${id}`
    if (!(await cache.get(pause))) {
      try {
        const meetLink = await ensureMeetLink(id)
        if (meetLink) return successResponse({ meetLink })
      } catch (error) {
        console.error('[Meet Link]', id, error?.message)
        await cache.set(pause, '1', 30)
      }
    }
    return errorResponse('The video link is not ready yet. Please try again in a minute.', 'NOT_READY', 404)
  } catch (err) {
    console.error('[Meet Link]', err.message)
    return apiError(err, 'Failed to fetch meet link')
  }
}