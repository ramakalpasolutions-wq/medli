import { apiError } from '@/lib/utils/apiError'
import { getSetting } from '@/lib/utils/platformSettings'
import { prisma } from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { cache } from '@/lib/cache'
import { updateConsultationEvent } from '@/lib/services/meet.service'
import { queueMeetLinkForBooking } from '@/lib/services/booking-notification.service'
import { smsQueue, emailQueue } from '@/lib/queues/setup'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'


export function OPTIONS() { return handleOptions() }

// ✅ Helper: extract IST date string (YYYY-MM-DD) from any Date/ISO string
function getIstDateString(dateInput) {
  return new Date(dateInput).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
}

export async function POST(request, { params }) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    const { id } = await params
    const body = await request.json()

    const booking = await prisma.booking.findUnique({ where: { id } })
    if (!booking) return errorResponse('Booking not found', 'NOT_FOUND', 404)

    if (booking.userId !== user.id && !['super_admin'].includes(user.role))
      return errorResponse('Access denied', 'FORBIDDEN', 403)

    if (booking.status !== 'confirmed')
      return errorResponse('Only confirmed bookings can be rescheduled', 'INVALID_STATUS', 400)

    if (new Date(booking.startTime) <= new Date())
      return errorResponse('Cannot reschedule past bookings', 'INVALID_TIME', 400)

    const { maxReschedules } = await getSetting('slot_rules')
    if (booking.rescheduleCount >= maxReschedules)
      return errorResponse(`Maximum ${maxReschedules} reschedules allowed`, 'RESCHEDULE_LIMIT', 400)

    const newStart = new Date(body.startTime)
    const length = booking.endTime ? new Date(booking.endTime) - new Date(booking.startTime) : 10 * 60000
    const newEnd = body.endTime ? new Date(body.endTime) : new Date(newStart.getTime() + length)
    if (Number.isNaN(newStart.getTime()) || Number.isNaN(newEnd.getTime()) || newEnd <= newStart)
      return errorResponse('Choose a valid new time', 'INVALID_TIME', 400)

    if (newStart <= new Date()) return errorResponse('New time must be in future', 'INVALID_TIME', 400)

    // Atomic slot check
    if (booking.doctorId) {
      const conflict = await prisma.booking.findFirst({
        where: {
          doctorId: booking.doctorId,
          startTime: newStart,
          status: { in: ['confirmed', 'pending_payment'] },
          NOT: { id },
        },
      })
      if (conflict) return errorResponse('New slot is already taken', 'SLOT_CONFLICT', 409)
    }

    const updateData = {
      startTime: newStart,
      endTime: newEnd,
      rescheduleCount: { increment: 1 },
    }

    // Update Google Calendar if online
    if (booking.type === 'online' && booking.calendarEventId) {
      try {
        await updateConsultationEvent({
          calendarEventId: booking.calendarEventId,
          newStartTime: newStart,
          newEndTime: newEnd,
          timezone: booking.timezone,
        })
      } catch (calErr) {
        console.error('[Reschedule] Calendar update failed:', calErr.message)
      }
    }

    // ✅ FIX: Use IST date for cache keys instead of UTC .toISOString()
    if (booking.doctorId) {
      const oldDate = getIstDateString(booking.startTime)
      const newDate = getIstDateString(newStart)
      await cache.del(`slots:${booking.doctorId}:${oldDate}`)
      await cache.del(`slots:${booking.doctorId}:${newDate}`)
    }

    const updated = await prisma.booking.update({
      where: { id },
      data: updateData,
    })

    // No link yet (Google was down or not set up at booking time): try
    // again now, after the new time is saved.
    if (updated.type === 'online' && !updated.meetLink) {
      await queueMeetLinkForBooking(updated)
    }

    // Queue notifications
    await smsQueue.add('booking_rescheduled', {
      userId: booking.userId,
      bookingId: booking.bookingId,
      newStartTime: newStart,
    })

    return successResponse(updated, 'Booking rescheduled')
  } catch (err) {
    console.error('[Reschedule]', err.message)
    return apiError(err, 'Could not reschedule this booking')
  }
}