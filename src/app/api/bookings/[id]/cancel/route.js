// C:\projects\medli2\src\app\api\bookings\[id]\cancel\route.js

import { apiError } from '@/lib/utils/apiError'
import { prisma }                from '@/lib/prisma'
import { verifyAuth }            from '@/lib/middleware/auth.middleware'
import { canManageHospital, canManageLab } from '@/lib/utils/entityAccess'
import { cache }                 from '@/lib/cache'
import { cancelConsultationEvent } from '@/lib/services/meet.service'
import { calculateRefundAmount, processRefund } from '@/lib/services/refund.service'
import { smsQueue, emailQueue }  from '@/lib/queues/setup'
import {
  successResponse,
  errorResponse,
  handleOptions,
} from '@/lib/utils/apiResponse'
import { OPEN_SETTLEMENT_STATUSES } from '@/lib/utils/payout'
import { notifyStaffBookingCancelled } from '@/lib/services/notification.service'
import { releaseCouponUsage } from '@/lib/services/coupon.service'

export function OPTIONS() {
  return handleOptions()
}

export async function POST(request, { params }) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    const { id } = await params
    const body = await request.json().catch(() => ({}))
    const authUserId = user.userId || user.id

    const booking = await prisma.booking.findUnique({
      where: { id },
      select: {
        id: true,
        bookingId: true,
        userId: true,
        doctorId: true,
        labId: true,
        hospitalId: true,
        type: true,
        status: true,
        startTime: true,
        paymentStatus: true,
        totalAmount: true,
        calendarEventId: true,
        isSettled: true,
        settlementId: true,
        labStatus: true,
      },
    })

    if (!booking) {
      return errorResponse('Booking not found', 'NOT_FOUND', 404)
    }

    const isOwner = booking.userId === authUserId
    // Admins may only cancel bookings at their own hospital / lab.
    const isAdmin =
      user.role === 'super_admin' ||
      (user.role === 'hospital_admin' && booking.hospitalId && (await canManageHospital(user, booking.hospitalId))) ||
      (user.role === 'lab_admin' && booking.labId && (await canManageLab(user, booking.labId)))

    if (!isOwner && !isAdmin) {
      return errorResponse('Access denied', 'FORBIDDEN', 403)
    }

    if (['cancelled', 'completed', 'refunded', 'no_show'].includes(booking.status)) {
      const label = booking.status === 'no_show' ? 'marked as no-show' : `already ${booking.status}`
      return errorResponse(`Booking is ${label} and cannot be cancelled`, 'INVALID_STATUS', 400)
    }

    // Money already paid out (or on its way) to the hospital / lab can't also
    // be refunded to the patient.
    const inPayout =
      booking.isSettled ||
      booking.settlementId ||
      (await prisma.settlement.findFirst({
        where:  { status: { in: OPEN_SETTLEMENT_STATUSES }, bookingIds: { has: booking.id } },
        select: { id: true },
      }))
    if (inPayout) {
      return errorResponse('This booking is already part of a payout and cannot be cancelled', 'ALREADY_SETTLED', 409)
    }

    const hoursSinceStart = (Date.now() - new Date(booking.startTime).getTime()) / 3600000
    if (isOwner && !isAdmin && hoursSinceStart > 0) {
      return errorResponse('This booking has already started and cannot be cancelled', 'BOOKING_PAST', 400)
    }
    if (hoursSinceStart > 48) {
      return errorResponse(
        'This booking is more than 2 days old. Mark it completed or no-show instead.',
        'BOOKING_PAST',
        400
      )
    }

    // Patient cancels → cancellation policy. Hospital, lab or MEDLI cancels →
    // it isn't the patient's doing, so they get everything back.
    const byStaff = isAdmin && !isOwner
    const wasPaid = booking.paymentStatus === 'paid' || booking.paymentStatus === 'partial_refund'
    const { refundPercent, refundAmount } = !wasPaid
      ? { refundPercent: 0, refundAmount: 0 }
      : byStaff
      ? { refundPercent: 100, refundAmount: Number(booking.totalAmount || 0) }
      : await calculateRefundAmount(booking)

    // Claim the cancellation first, so two taps can't both cancel and refund.
    const claimed = await prisma.booking.updateMany({
      where: { id: booking.id, status: booking.status },
      data: {
        status:             'cancelled',
        cancellationReason: body.reason || null,
        cancelledBy:        authUserId,
        refundAmount,
      },
    })
    if (claimed.count !== 1) {
      return errorResponse('This booking was just changed. Refresh and try again.', 'CONFLICT', 409)
    }

    if (booking.type === 'online' && booking.calendarEventId) {
      try {
        await cancelConsultationEvent({ calendarEventId: booking.calendarEventId })
      } catch (calErr) {
        console.error('[Cancel] Calendar cancellation failed:', calErr.message)
      }
    }

    if (booking.doctorId) {
      const date = new Date(booking.startTime).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
      await cache.del(`slots:${booking.doctorId}:${date}`)
    }

    // The coupon can be used again if nothing was paid, or the patient isn't the one who cancelled.
    if (!wasPaid || byStaff) await releaseCouponUsage(booking.id)

    const refundEligible = refundAmount > 0

    let refundResult = null
    let refundError = null

    if (refundEligible) {
      // The booking is already cancelled. If the gateway refund fails, keep
      // the cancellation and report it; the refund row is marked failed and
      // can be retried from Super Admin → Refunds.
      try {
        refundResult = await processRefund({
          bookingId:   booking.id,
          initiatedBy: authUserId,
          reason:      body.reason || (byStaff ? 'Cancelled by the hospital / lab' : 'Booking cancelled by user'),
          fixed:       { refundPercent, refundAmount },
        })
      } catch (refundErr) {
        console.error('[Cancel] Refund failed; booking stays cancelled:', refundErr.message)
        refundError = refundErr.message
      }

    }

    const notice = { userId: booking.userId, bookingId: booking.bookingId, refundAmount, refundPercent }
    try {
      await Promise.all([
        smsQueue.add('booking_cancelled', notice),
        emailQueue.add('booking_cancelled', notice),
      ])
    } catch (queueErr) {
      console.error('[Cancel] Patient message queue failed:', queueErr?.message)
    }

    // Push to hospital admin / lab admin / doctor. Never fail the cancel.
    try {
      await notifyStaffBookingCancelled({ bookingId: booking.id })
    } catch (pushErr) {
      console.error('[Cancel] Staff push queue failed:', pushErr?.message)
    }

    const updated = await prisma.booking.findUnique({ where: { id: booking.id } })

    return successResponse(
      {
        booking:         updated,
        refundAmount,
        refundPercent,
        refundInitiated: !!refundResult,
        refundStatus:    refundResult?.status || (refundError ? 'failed' : null),
        refundMessage:   refundError
          ? `Booking cancelled. Your refund of ₹${refundAmount} could not be started automatically; our team will process it.`
          : refundResult
          ? `Refund of ₹${refundAmount} (${refundPercent}%) has been initiated successfully.`
          : refundAmount > 0
          ? `Eligible refund is ₹${refundAmount} (${refundPercent}%).`
          : 'No refund applicable as per cancellation policy.',
      },
      'Booking cancelled successfully'
    )
  } catch (err) {
    console.error('[Cancel Booking]', err.message)

    return apiError(err, 'Failed to cancel booking')
  }
}