// Import lazily to avoid bundling BullMQ in client chunks
import { smsQueue, emailQueue, pushQueue } from '@/lib/queues/setup'

export async function queueBookingConfirmationEmail({ userId, bookingId }) {
  if (!userId || !bookingId) return

  try {
    await emailQueue.add(
      'booking_confirmed',
      { userId, bookingId },
      { jobId: `booking-confirmed-email-${bookingId}` },
    )
  } catch (error) {
    // Email delivery must not change the payment/booking result.
    console.error('[Booking confirmation email] Queue failed:', error?.message)
  }
}

export async function notifyBookingConfirmed({ userId, bookingId, type }) {
  await smsQueue.add('booking_confirmed',  { userId, bookingId, type })
  await queueBookingConfirmationEmail({ userId, bookingId })
  await pushQueue.add('booking_confirmed',  { userId, bookingId, type })
}

export async function notifyBookingCancelled({ userId, bookingId, refundAmount, refundPercent }) {
  await smsQueue.add('booking_cancelled',  { userId, bookingId, refundAmount, refundPercent })
  await emailQueue.add('booking_cancelled', { userId, bookingId, refundAmount, refundPercent })
  await pushQueue.add('booking_cancelled',  { userId, bookingId, refundAmount, refundPercent })
}

export async function notifyRefundProcessed({ userId, refundNumber, refundAmount, bookingId }) {
  await emailQueue.add('refund_processed', { userId, refundNumber, refundAmount, bookingId })
  await smsQueue.add('refund_processed',   { userId, refundNumber, refundAmount, bookingId })
  await pushQueue.add('refund_processed',  { userId, refundNumber, refundAmount })
}

export async function notifySettlementDone({ entityType, entityId, entityName, settlementNumber, amount }) {
  await emailQueue.add('settlement_done', { entityType, entityId, entityName, settlementNumber, amount })
}

export async function notifyLabReportReady({ userId, bookingId, labName }) {
  await smsQueue.add('lab_report_ready',  { userId, bookingId, labName })
  await emailQueue.add('lab_report_ready', { userId, bookingId, labName })
  await pushQueue.add('lab_report_ready',  { userId, bookingId, labName })
}

export async function notifyHospitalApproved({ hospitalId, contactEmail, hospitalName }) {
  await emailQueue.add('hospital_approved', {
    to: contactEmail,
    hospitalName,
    hospitalId,
  })
}

/*
 * Staff push (hospital admin / lab admin / doctor).
 *
 * `bookingId` is the Booking document id. The push worker resolves the
 * recipients (Hospital.adminUserId, Lab.adminUserId, Doctor.userId) and
 * their device tokens. Deterministic jobIds keep webhook + verify + status
 * from pushing the same confirmation twice. Never throws.
 */
async function queueStaffBookingPush(jobName, bookingId) {
  if (!bookingId) return

  try {
    await pushQueue.add(
      jobName,
      { bookingId: String(bookingId) },
      { jobId: `${jobName}-${bookingId}` },
    )
  } catch (error) {
    console.error(`[Staff push] ${jobName} queue failed:`, error?.message)
  }
}

export async function notifyStaffBookingConfirmed({ bookingId }) {
  await queueStaffBookingPush('staff_booking_confirmed', bookingId)
}

export async function notifyStaffBookingCancelled({ bookingId }) {
  await queueStaffBookingPush('staff_booking_cancelled', bookingId)
}
