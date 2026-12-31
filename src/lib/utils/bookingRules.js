// src/lib/utils/bookingRules.js

const EARLY_MINUTES = 30

/** Why this visit can't be closed yet (completed / no-show), or null. */
export function closeVisitError(booking, status) {
  const minutesLeft = (new Date(booking.startTime).getTime() - Date.now()) / 60000
  const limit = status === 'no_show' ? 0 : EARLY_MINUTES
  if (minutesLeft > limit) {
    return status === 'no_show'
      ? 'A patient can be marked no-show only after the appointment time'
      : 'This appointment has not started yet, so it cannot be completed'
  }
  return null
}

/** Why the lab can't work on (or upload a report for) this booking, or null. */
export function labWorkError(booking) {
  if (['cancelled', 'refunded', 'no_show'].includes(booking.status)) {
    return 'This booking was cancelled and cannot be updated'
  }
  if (booking.paymentStatus !== 'paid') return 'This booking is not paid yet'
  if (!['confirmed', 'completed'].includes(booking.status)) return 'This booking is not confirmed yet'
  return null
}

const LAB_STEPS = ['sample_collected', 'processing', 'report_ready']

/** Why the lab status can't change to `next`, or null. */
export function labStepError(booking, next) {
  const blocked = labWorkError(booking)
  if (blocked) return blocked
  if (next === 'report_ready' && !booking.reportR2Key) return 'Upload the report first'
  if (LAB_STEPS.indexOf(next) < LAB_STEPS.indexOf(booking.labStatus)) {
    return 'The lab status cannot go back to an earlier step'
  }
  return null
}
