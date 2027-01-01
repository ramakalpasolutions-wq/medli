
import { HttpError } from '@/lib/utils/httpError'
import { prisma } from '@/lib/prisma'
import { validateCoupon } from './coupon.service'
import { getSetting } from '@/lib/utils/platformSettings'

// ============================================================
// MONEY HELPER
// ============================================================

function round2(value) {
  const number = Number(value || 0)

  if (!Number.isFinite(number)) {
    return 0
  }

  return (
    Math.round(
      (number + Number.EPSILON) * 100
    ) / 100
  )
}

// ============================================================
// CALCULATE COUPON DISCOUNT
// ============================================================

export function calculateDiscount(coupon, amount) {
  const safeAmount = round2(amount)

  if (!coupon || safeAmount <= 0) {
    return 0
  }

  const discountValue =
    Number(coupon.discountValue || 0)

  let discount = 0

  if (coupon.discountType === 'percent') {
    discount = round2(
      (safeAmount * discountValue) / 100
    )
  } else if (coupon.discountType === 'fixed') {
    discount = round2(discountValue)
  }

  const maxDiscountAmount =
    Number(coupon.maxDiscountAmount || 0)

  if (
    maxDiscountAmount > 0 &&
    discount > maxDiscountAmount
  ) {
    discount = maxDiscountAmount
  }

  if (discount < 0) {
    discount = 0
  }

  if (discount > safeAmount) {
    discount = safeAmount
  }

  return round2(discount)
}

// ============================================================
// CALCULATE BOOKING PRICE
// ============================================================

export async function calculateBookingPrice({
  bookingType,
  entityId,
  baseAmount,
  couponCode,
  userId,
  strictCoupon = false,
}) {
  // ----------------------------------------------------------
  // 1. VALIDATION
  // ----------------------------------------------------------

  if (!bookingType) {
    throw new Error(
      'Booking type is required for pricing'
    )
  }

  if (!entityId) {
    throw new Error(
      'Entity ID is required for pricing'
    )
  }

  const allowedTypes = [
    'hospital',
    'online',
    'lab',
  ]

  if (!allowedTypes.includes(bookingType)) {
    throw new Error('Invalid booking type')
  }

  const baseFee = round2(baseAmount)

  if (baseFee <= 0) {
    throw new Error(
      'Base booking amount must be greater than zero'
    )
  }

  // ----------------------------------------------------------
  // 2. GET PLATFORM FEE PERCENTAGE
  // ----------------------------------------------------------

  let platformFeePercent =
    bookingType === 'lab' ? 8 : 10

  // Hospital and online consultation bookings
  if (
    bookingType === 'hospital' ||
    bookingType === 'online'
  ) {
    const hospital =
      await prisma.hospital.findUnique({
        where: {
          id: entityId,
        },
        select: {
          id: true,
          name: true,
          platformFeePercent: true,
          isActive: true,
        },
      })

    if (!hospital || !hospital.isActive) {
      throw new Error(
        'Hospital not found or inactive'
      )
    }

    // Use the hospital-specific configured percentage.
    // Only fall back to 10 if the value is null/undefined.
    // A configured 0% rate remains valid.

    platformFeePercent = Number(
      hospital.platformFeePercent ?? 10
    )

    console.log(
      '[Pricing] Hospital platform fee configuration:',
      {
        hospitalId: hospital.id,
        hospitalName: hospital.name,
        platformFeePercent,
      }
    )

  } else if (bookingType === 'lab') {
    const lab =
      await prisma.lab.findUnique({
        where: {
          id: entityId,
        },
        select: {
          id: true,
          name: true,
          platformFeePercent: true,
          isActive: true,
        },
      })

    if (!lab || !lab.isActive) {
      throw new Error(
        'Lab not found or inactive'
      )
    }

    platformFeePercent = Number(
      lab.platformFeePercent ?? 8
    )

    console.log(
      '[Pricing] Lab platform fee configuration:',
      {
        labId: lab.id,
        labName: lab.name,
        platformFeePercent,
      }
    )
  }

  // IMPORTANT FIX:
  // Do not override hospital/online platformFeePercent to 0.
  // All booking types use their configured entity percentage.

  if (
    !Number.isFinite(platformFeePercent) ||
    platformFeePercent < 0
  ) {
    throw new Error(
      'Invalid platform fee configuration'
    )
  }

  // ----------------------------------------------------------
  // 3. VALIDATE COUPON
  // ----------------------------------------------------------

  let appliedCoupon = null
  let couponType = null
  let couponDiscount = 0
  let adminCouponDiscount = 0

  if (
    couponCode &&
    String(couponCode).trim()
  ) {
    try {
      appliedCoupon = await validateCoupon({
        code: String(couponCode).trim(),
        bookingType,
        amount: baseFee,
        entityId,
        userId,
      })

      couponType =
        appliedCoupon?.couponType || null

    } catch (couponError) {
      console.warn(
        '[Pricing] Coupon rejected:',
        couponError.message
      )

      if (strictCoupon) {
        throw new HttpError(400, `${couponError.message}. Remove the coupon to continue.`, 'COUPON_INVALID')
      }

      appliedCoupon = null
      couponType = null
    }
  }

  // ----------------------------------------------------------
  // 4. APPLY HOSPITAL / LAB DISCOUNT
  // ----------------------------------------------------------

  let discountedFee = baseFee

  if (
    appliedCoupon &&
    (
      couponType === 'hospital' ||
      couponType === 'lab'
    )
  ) {
    couponDiscount =
      calculateDiscount(
        appliedCoupon,
        baseFee
      )

    discountedFee = round2(
      baseFee - couponDiscount
    )
  }

  if (discountedFee < 0) {
    discountedFee = 0
  }

  // ----------------------------------------------------------
  // 5. CALCULATE PLATFORM FEE
  // ----------------------------------------------------------

  // Platform fee is calculated on the service amount
  // after any hospital/lab coupon discount.

  const platformFee = round2(
    (
      discountedFee *
      platformFeePercent
    ) / 100
  )

  // ----------------------------------------------------------
  // 6. CALCULATE GST
  // ----------------------------------------------------------

  // GST is charged on the platform fee only, at the rate from
  // Super Admin → Settings (18% until changed).

  const { gstRate: gstPercent } = await getSetting('gst_config')

  const gst = round2(
    platformFee * (gstPercent / 100)
  )

  // ----------------------------------------------------------
  // 7. SUBTOTAL
  // ----------------------------------------------------------

  const subtotal = round2(
    discountedFee +
    platformFee +
    gst
  )

  // ----------------------------------------------------------
  // 8. APPLY PLATFORM COUPON
  // ----------------------------------------------------------

  let totalAmount = subtotal

  if (
    appliedCoupon &&
    couponType === 'platform'
  ) {
    adminCouponDiscount =
      calculateDiscount(
        appliedCoupon,
        subtotal
      )

    totalAmount = round2(
      subtotal - adminCouponDiscount
    )
  }

  if (totalAmount < 0) {
    totalAmount = 0
  }

  // ----------------------------------------------------------
  // 9. PAYMENT VALIDATION
  // ----------------------------------------------------------

  if (
    !Number.isFinite(totalAmount) ||
    totalAmount <= 0
  ) {
    throw new Error(
      'Final payable amount must be greater than zero'
    )
  }

  // ----------------------------------------------------------
  // 10. LOG FINAL PRICING
  // ----------------------------------------------------------

  console.log(
    '[Pricing] Final booking calculation:',
    {
      bookingType,
      entityId,
      baseFee,
      couponCode:
        appliedCoupon?.code || null,
      couponType,
      couponDiscount,
      discountedFee,
      platformFeePercent,
      platformFee,
      gstPercent,
      gst,
      subtotal,
      adminCouponDiscount,
      totalAmount,
    }
  )

  // ----------------------------------------------------------
  // 11. RETURN PRICING
  // ----------------------------------------------------------

  return {
    baseFee: round2(baseFee),

    couponCode:
      appliedCoupon?.code || null,

    couponType:
      couponType || null,

    couponDiscount:
      round2(couponDiscount),

    discountedFee:
      round2(discountedFee),

    platformFeePercent:
      round2(platformFeePercent),

    platformFee:
      round2(platformFee),

    gstPercent,

    gst:
      round2(gst),

    subtotal:
      round2(subtotal),

    adminCouponDiscount:
      round2(adminCouponDiscount),

    totalAmount:
      round2(totalAmount),

    appliedCoupon,
  }
}
