import { prisma } from '../prisma.js'

export async function validateCoupon({
  code,
  bookingType,
  amount,
  entityId,
  userId,
}) {
  const found = await prisma.coupon.findUnique({ where: { code } })

  if (!found) throw new Error('Coupon not found')
  // Uses held by bookings nobody paid for are free again.
  const coupon = (await releaseUnpaidUses(found)) ? await prisma.coupon.findUnique({ where: { code } }) : found
  if (!coupon.isActive) throw new Error('Coupon is inactive')

  const now = new Date()
  if (coupon.validFrom && new Date(coupon.validFrom) > now)
    throw new Error('Coupon is not yet valid')
  if (coupon.validUntil && new Date(coupon.validUntil) < now)
    throw new Error('Coupon has expired')

  if (amount < coupon.minOrderAmount)
    throw new Error(`Minimum order amount is ₹${coupon.minOrderAmount}`)

  if (coupon.totalUsageLimit !== null &&
    coupon.currentUsageCount >= coupon.totalUsageLimit)
    throw new Error('Coupon usage limit reached')

  // Per-user limit
  if (coupon.perUserLimit > 0) {
    const userUsage = await prisma.couponUsage.count({
      where: { couponId: coupon.id, userId },
    })
    if (userUsage >= coupon.perUserLimit)
      throw new Error('You have already used this coupon')
  }

  // Booking type match
  if (coupon.applicableBookingTypes.length > 0 &&
    !coupon.applicableBookingTypes.includes(bookingType))
    throw new Error('Coupon not valid for this booking type')

  // Scope (entity) check
  if (coupon.applicableFor !== 'all') {
    if (bookingType === 'hospital' || bookingType === 'online') {
      if (coupon.hospitalIds.length > 0 && !coupon.hospitalIds.includes(entityId))
        throw new Error('Coupon not valid for this hospital')
    }
    if (bookingType === 'lab') {
      if (coupon.labIds.length > 0 && !coupon.labIds.includes(entityId))
        throw new Error('Coupon not valid for this lab')
    }
  }

  return coupon
}

export async function recordCouponUsage({
  couponId,
  couponCode,
  userId,
  bookingId,
  discountAmount,
  appliedOn,
}) {
  await Promise.all([
    prisma.couponUsage.create({
      data: {
        couponId,
        couponCode,
        userId,
        bookingId,
        discountAmount,
        appliedOn,
      },
    }),
    prisma.coupon.update({
      where: { id: couponId },
      data: { currentUsageCount: { increment: 1 } },
    }),
  ])
}

// ─── Giving a use back ───────────────────────────────────────────────────
// A use is taken when the booking is made and holds for as long as the slot
// does. If the payment never comes, or the booking is cancelled, it returns.

const UNPAID_HOLD_MS = 15 * 60 * 1000

async function removeUses(uses) {
  let removed = 0
  for (const use of uses) {
    const { count } = await prisma.couponUsage.deleteMany({ where: { id: use.id } })
    if (!count) continue
    removed += count
    await prisma.coupon.updateMany({
      where: { id: use.couponId, currentUsageCount: { gt: 0 } },
      data:  { currentUsageCount: { decrement: 1 } },
    })
  }
  return removed
}

async function releaseUnpaidUses(coupon) {
  const old = await prisma.couponUsage.findMany({
    where:  { couponId: coupon.id, createdAt: { lt: new Date(Date.now() - UNPAID_HOLD_MS) } },
    select: { id: true, couponId: true, bookingId: true },
  })
  if (!old.length) return 0

  const unpaid = await prisma.booking.findMany({
    where: {
      id:            { in: old.map((use) => use.bookingId) },
      paymentStatus: { in: ['pending', 'failed'] },
      status:        { in: ['created', 'pending_payment', 'cancelled'] },
    },
    select: { id: true },
  })
  const ids = new Set(unpaid.map((booking) => booking.id))
  return removeUses(old.filter((use) => ids.has(use.bookingId)))
}

/** Give back the coupon use of a booking that was cancelled. */
export async function releaseCouponUsage(bookingId) {
  try {
    await removeUses(await prisma.couponUsage.findMany({ where: { bookingId } }))
  } catch (error) {
    console.error('[Coupon] release failed:', error?.message)
  }
}

/** A late payment came in after its use was given back: count it again. */
export async function keepCouponUsage(booking) {
  if (!booking?.couponCode) return
  try {
    if (await prisma.couponUsage.findFirst({ where: { bookingId: booking.id } })) return
    const coupon = await prisma.coupon.findUnique({ where: { code: booking.couponCode } })
    if (!coupon) return
    await recordCouponUsage({
      couponId:       coupon.id,
      couponCode:     coupon.code,
      userId:         booking.userId,
      bookingId:      booking.id,
      discountAmount: (booking.couponDiscount || 0) + (booking.adminCouponDiscount || 0),
      appliedOn:      booking.type,
    })
  } catch (error) {
    console.error('[Coupon] recording use failed:', error?.message)
  }
}
