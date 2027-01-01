import { apiError, HttpError } from '@/lib/utils/apiError'
import { withLock } from '@/lib/lock'
import { findSlotConflict } from '@/lib/services/slot-guard.service'
import { bookingTimeError, findDoctorSlot, labTimeError } from '@/lib/utils/slotRules'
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
    const timeProblem = bookingTimeError(newStart)
    if (timeProblem) return errorResponse(timeProblem, 'INVALID_TIME', 400)

    const length = booking.endTime ? new Date(booking.endTime) - new Date(booking.startTime) : 30 * 60000
    let newEnd = new Date(newStart.getTime() + length)

    // Check and save together, so nobody takes the new slot in between.
    const move = async () => {
      if (booking.doctorId) {
        const doctor = await prisma.doctor.findUnique({ where: { id: booking.doctorId } })
        if (!doctor?.isActive) throw new HttpError(400, 'This doctor is not taking bookings right now', 'DOCTOR_UNAVAILABLE')
        const slot = findDoctorSlot(doctor, newStart)
        if (slot.error) throw new HttpError(400, slot.error, 'SLOT_UNAVAILABLE')
        newEnd = slot.endTime

        const conflict = await findSlotConflict(
          { id: booking.id, doctorId: booking.doctorId, startTime: newStart, endTime: newEnd },
          { includeHolds: true }
        )
        if (conflict) throw new HttpError(409, 'New slot is already taken', 'SLOT_CONFLICT')
      } else if (booking.labId) {
        const lab = await prisma.lab.findUnique({ where: { id: booking.labId } })
        const problem = labTimeError(lab, booking.collectionType, newStart)
        if (problem) throw new HttpError(400, problem, 'SLOT_UNAVAILABLE')
      }

      const moved = await prisma.booking.updateMany({
        where: { id, status: 'confirmed', rescheduleCount: booking.rescheduleCount },
        data:  {
          startTime: newStart,
          endTime: newEnd,
          rescheduleCount: { increment: 1 },
          reminderSentAt: null,
        },
      })
      if (moved.count !== 1) throw new HttpError(409, 'This booking was just changed. Refresh and try again.', 'CONFLICT')
      return prisma.booking.findUnique({ where: { id } })
    }
    const updated = await withLock(booking.doctorId ? `doctor:${booking.doctorId}` : `booking:${id}`, move)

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

    // No link yet (Google was down or not set up at booking time): try
    // again now, after the new time is saved.
    if (updated.type === 'online' && !updated.meetLink) {
      await queueMeetLinkForBooking(updated)
    }

    // Queue notifications
    const notice = { userId: booking.userId, bookingId: booking.bookingId, newStartTime: newStart }
    try {
      await Promise.all([
        smsQueue.add('booking_rescheduled', notice),
        emailQueue.add('booking_rescheduled', notice),
      ])
    } catch (queueErr) {
      console.error('[Reschedule] Patient message queue failed:', queueErr?.message)
    }

    return successResponse(updated, 'Booking rescheduled')
  } catch (err) {
    console.error('[Reschedule]', err.message)
    return apiError(err, 'Could not reschedule this booking')
  }
}