// src/lib/utils/payout.js
//
// The one payout formula, used by every "To pay" screen and by the
// settlement that is actually created.
//
// The patient pays: service price − the hospital/lab's own coupon
//                   + platform fee + GST − MEDLI's coupon.
// The hospital/lab earns: service price − its own coupon − refunds.
// Platform fee and GST are MEDLI's, and MEDLI's own coupon is MEDLI's cost.

export const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100

const sum = (rows, pick) => round2(rows.reduce((s, r) => s + (Number(pick(r)) || 0), 0))

export const PAYOUT_BOOKING_SELECT = {
  id: true, bookingId: true, hospitalId: true, labId: true,
  baseFee: true, couponDiscount: true, platformFee: true, gst: true,
  adminCouponDiscount: true, totalAmount: true, refundAmount: true, createdAt: true,
}

/** Money is owed only once the visit happened / the report was delivered. */
export const PAYABLE_BOOKING_WHERE = {
  isSettled:     false,
  paymentStatus: 'paid',
  status:        'completed',
}

export const OPEN_SETTLEMENT_STATUSES = ['pending', 'processing', 'on_hold']

/** gross − platformFee − gst − couponAbsorbed − refundsDeducted = net */
export function computePayout(bookings) {
  const platformFee     = sum(bookings, (b) => b.platformFee)
  const gst             = sum(bookings, (b) => b.gst)
  const couponAbsorbed  = sum(bookings, (b) => b.couponDiscount)
  const refundsDeducted = sum(bookings, (b) => b.refundAmount)
  const grossAmount     = round2(sum(bookings, (b) => b.baseFee) + platformFee + gst)

  return {
    totalBookings: bookings.length,
    grossAmount,
    platformFee,
    gst,
    couponAbsorbed,
    refundsDeducted,
    netSettlementAmount: round2(
      Math.max(0, grossAmount - platformFee - gst - couponAbsorbed - refundsDeducted)
    ),
  }
}

/** Revenue = paid bookings that went ahead. Cancelled ones are refunds. */
export const REVENUE_BOOKING_WHERE = { paymentStatus: 'paid', status: { notIn: ['cancelled', 'refunded'] } }
export const isRevenueBooking = (b) =>
  b.paymentStatus === 'paid' && !['cancelled', 'refunded'].includes(b.status)
