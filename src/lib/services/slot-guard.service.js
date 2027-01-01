// src/lib/services/slot-guard.service.js
//
// An unpaid booking holds its doctor slot for only 15 minutes, but the
// Cashfree payment can still complete later. Before any payment path
// (webhook, /verify, /status) confirms a booking, it calls
// guardSlotBeforeConfirm(). If the slot was taken meanwhile, or the
// booking was cancelled, the booking is cancelled and fully refunded
// instead of being confirmed on top of someone else.

import { prisma } from '../prisma.js'
import { withLock } from '../lock.js'
import { processRefund } from './refund.service.js'
import { issueBookingInvoice } from './invoice.service.js'
import { keepCouponUsage } from './coupon.service.js'

export const SLOT_HOLD_MS = 15 * 60 * 1000

export const SLOT_TAKEN_REASON =
  'This slot was booked by another patient before your payment completed. A full refund has been issued.'

const CANCELLED_REASON =
  'Payment arrived after this booking was cancelled. A full refund has been issued.'

/**
 * Another booking that overlaps this booking's doctor slot.
 * includeHolds: also count other unpaid bookings still inside their hold.
 */
export async function findSlotConflict(booking, { includeHolds = false } = {}) {
  if (!booking?.doctorId || !booking.startTime) return null

  const start = new Date(booking.startTime)
  const end = booking.endTime
    ? new Date(booking.endTime)
    : new Date(start.getTime() + 60 * 1000)

  // Paid for, but the payment call hasn't finished confirming it yet.
  const claimed = {
    status:        { in: ['created', 'pending_payment'] },
    slotClaimedAt: { gte: new Date(0) },
  }

  const statusFilter = includeHolds
    ? {
        OR: [
          { status: { in: ['confirmed', 'completed'] } },
          claimed,
          {
            status:    { in: ['created', 'pending_payment'] },
            createdAt: { gte: new Date(Date.now() - SLOT_HOLD_MS) },
          },
        ],
      }
    : { OR: [{ status: { in: ['confirmed', 'completed'] } }, claimed] }

  return prisma.booking.findFirst({
    where: {
      id:        { not: booking.id },
      doctorId:  booking.doctorId,
      startTime: { lt: end },
      endTime:   { gt: start },
      ...statusFilter,
    },
    select: { id: true, bookingId: true },
  })
}

/**
 * Call after the payment record is marked successful, before marking the
 * booking confirmed. Returns { ok: true } to go ahead, or
 * { ok: false, booking } when the booking was cancelled and refunded.
 */
export async function guardSlotBeforeConfirm(booking) {
  if (!booking) return { ok: true }

  // One payment at a time per doctor: when two people pay for the same slot
  // together, the first claims it and the second is refunded.
  const key = booking.doctorId ? `doctor:${booking.doctorId}` : `booking:${booking.id}`
  return withLock(key, async () => {
    const fresh = await prisma.booking.findUnique({ where: { id: booking.id } })
    const result = await claimSlot(fresh || booking)
    if (result.ok && fresh) {
      await issueBookingInvoice(fresh)
      await keepCouponUsage(fresh)
    }
    return result
  })
}

async function claimSlot(booking) {

  // Already confirmed by an earlier call — nothing to re-check.
  if (['confirmed', 'completed'].includes(booking.status)) {
    return { ok: true }
  }

  let reason = null

  if (['cancelled', 'refunded', 'no_show'].includes(booking.status)) {
    reason = booking.cancellationReason || CANCELLED_REASON
  } else {
    const conflict = await findSlotConflict(booking)
    if (conflict) {
      console.warn('[SlotGuard] Slot taken; refunding late payment', {
        bookingId:   booking.bookingId,
        conflicting: conflict.bookingId,
      })
      reason = SLOT_TAKEN_REASON
    }
  }

  if (!reason) {
    await prisma.booking.update({
      where: { id: booking.id },
      data:  { slotClaimedAt: new Date() },
    })
    return { ok: true }
  }

  // Already refunded on an earlier webhook/verify call: leave it alone.
  if (['refunded', 'partial_refund'].includes(booking.paymentStatus)) {
    return { ok: false, booking }
  }

  const cancelled = await prisma.booking.update({
    where: { id: booking.id },
    data: {
      status:             'cancelled',
      paymentStatus:      'paid',
      cancellationReason: reason,
      cancelledBy:        booking.cancelledBy || 'system',
    },
  })

  // processRefund is idempotent per booking, so webhook + verify racing
  // here can't refund twice.
  try {
    await processRefund({
      bookingId:   booking.id,
      initiatedBy: null, // system action; field holds a user ObjectId
      reason,
      fullRefund:  true,
    })
  } catch (err) {
    // The booking stays cancelled + paid, which shows up in the
    // super-admin refunds view for a manual retry.
    console.error('[SlotGuard] Auto-refund failed:', {
      bookingId: booking.bookingId,
      error:     err?.message,
    })
  }

  const fresh = await prisma.booking.findUnique({ where: { id: booking.id } })
  return { ok: false, booking: fresh || cancelled }
}
