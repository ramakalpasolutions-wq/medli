// src/lib/services/invoice.service.js

import { prisma } from '../prisma.js'
import { getSetting } from '../utils/platformSettings.js'

/**
 * Generates a unique invoice number
 *
 * Invoice:
 * INV-YYYYMMDD-XXXXX
 *
 * Credit Note:
 * CN-YYYYMMDD-XXXXX
 */
async function generateInvoiceNumber(type = 'invoice') {
  const prefix =
    type === 'credit_note'
      ? 'CN'
      : 'INV'

  const date = new Date()
    .toISOString()
    .slice(0, 10)
    .replace(/-/g, '')

  const random =
    Math.floor(
      10000 + Math.random() * 90000
    )

  const candidate =
    `${prefix}-${date}-${random}`

  const existing =
    await prisma.invoice.findUnique({
      where: {
        invoiceNumber: candidate,
      },

      select: {
        id: true,
      },
    })

  if (existing) {
    return generateInvoiceNumber(type)
  }

  return candidate
}

/**
 * Issue the invoice for a booking once its payment is in. Safe to call again:
 * a booking has one invoice. Never throws, so it can't undo a payment.
 */
export async function issueBookingInvoice(booking) {
  try {
    const existing = await prisma.invoice.findFirst({
      where: { bookingId: booking.id, type: 'invoice' },
    })
    if (existing) return existing

    const label =
      booking.type === 'lab' ? 'Lab tests' : booking.type === 'online' ? 'Online consultation' : 'Hospital consultation'
    const items = booking.invoiceItems?.length
      ? booking.invoiceItems
      : [{ description: label, quantity: 1, rate: booking.baseFee || 0, amount: booking.baseFee || 0 }]

    const gst = await getSetting('gst_config')
    const isLab = booking.type === 'lab'

    return await prisma.invoice.create({
      data: {
        invoiceNumber:       await generateInvoiceNumber('invoice'),
        bookingId:           booking.id,
        userId:              booking.userId,
        entityType:          isLab ? 'lab' : 'hospital',
        entityId:            booking.labId || booking.hospitalId || null,
        items,
        baseFee:             booking.baseFee || 0,
        couponCode:          booking.couponCode || null,
        couponDiscount:      booking.couponDiscount || 0,
        couponType:          booking.couponType || null,
        discountedFee:       booking.discountedFee || 0,
        platformFeePercent:  booking.platformFeePercent || 0,
        platformFee:         booking.platformFee || 0,
        gstPercent:          booking.gstPercent ?? 18,
        gst:                 booking.gst || 0,
        subtotal:            booking.subtotal || 0,
        adminCouponDiscount: booking.adminCouponDiscount || 0,
        totalAmount:         booking.totalAmount || 0,
        gstDetails: {
          medliGstin: gst.gstin || process.env.MEDLI_GSTIN || null,
          hsnCode:    (isLab ? gst.hsnLab : gst.hsnConsultation) || (isLab ? '998931' : '999311'),
          gstRate:    booking.gstPercent ?? 18,
        },
        paymentMode:         'online',
        paymentMethod:       'Cashfree',
        cashfreePaymentId:   booking.cashfreePaymentId || null,
        cashfreeOrderId:     booking.cashfreeOrderId || null,
        type:                'invoice',
      },
    })
  } catch (error) {
    console.error('[Invoice] Could not issue invoice for', booking?.bookingId, error?.message)
    return null
  }
}

/**
 * Creates a credit note after booking
 * cancellation / refund.
 *
 * Also protected against accidental duplicate
 * credit notes for the same booking.
 */
export async function createCreditNote(
  booking,
  refundAmount,
  refundPercent
) {
  try {
    if (!booking?.id) {
      throw new Error(
        'Booking is required for credit note'
      )
    }

    if (
      !refundAmount ||
      Number(refundAmount) <= 0
    ) {
      throw new Error(
        'Invalid refund amount'
      )
    }

    // --------------------------------------------------
    // CHECK EXISTING CREDIT NOTE
    // --------------------------------------------------

    const existingCreditNote =
      await prisma.invoice.findFirst({
        where: {
          bookingId:
            booking.id,

          type:
            'credit_note',
        },
      })

    if (existingCreditNote) {
      console.log(
        '[Credit Note] Existing:',
        existingCreditNote.invoiceNumber
      )

      return existingCreditNote
    }

    // --------------------------------------------------
    // GENERATE CREDIT NOTE NUMBER
    // --------------------------------------------------

    const invoiceNumber =
      await generateInvoiceNumber(
        'credit_note'
      )

    const amount =
      Number(refundAmount)

    const percent =
      Number(refundPercent || 0)

    // --------------------------------------------------
    // ITEMS
    // --------------------------------------------------

    const items = [
      {
        description:
          `Refund for Booking ${booking.bookingId}` +
          ` (${percent}% of ₹${booking.totalAmount})`,

        quantity:
          1,

        rate:
          -amount,

        amount:
          -amount,
      },
    ]

    // --------------------------------------------------
    // CREATE CREDIT NOTE
    // --------------------------------------------------

    const creditNote =
      await prisma.invoice.create({
        data: {
          invoiceNumber,

          bookingId:
            booking.id,

          userId:
            booking.userId,

          entityType:
            booking.type === 'lab'
              ? 'lab'
              : 'hospital',

          entityId:
            booking.labId ||
            booking.hospitalId ||
            null,

          items,

          totalAmount:
            -amount,

          paymentMode:
            'Online',

          paymentMethod:
            'Cashfree',

          cashfreePaymentId:
            booking.cashfreePaymentId ||
            null,

          cashfreeOrderId:
            booking.cashfreeOrderId ||
            null,

          type:
            'credit_note',
        },
      })

    console.log(
      '[Credit Note] ✅ Created:',
      creditNote.invoiceNumber,
      '| Booking:',
      booking.bookingId
    )

    return creditNote
  } catch (error) {
    console.error(
      '[Credit Note] ❌ Creation failed:',
      error.message
    )

    return null
  }
} 