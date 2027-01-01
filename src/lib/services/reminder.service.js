// src/lib/services/reminder.service.js
//
// One reminder per visit, the day before (or a few hours before, when it was
// booked late). The worker calls this every few minutes.

import { prisma } from '../prisma.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/**
 * Finds the visits that need a reminder now and hands each to `send(booking)`.
 * A visit is marked first, so two workers never remind the same person twice.
 */
export async function sendDueReminders(send, now = new Date()) {
  const due = await prisma.booking.findMany({
    where: {
      status:        'confirmed',
      paymentStatus: 'paid',
      startTime:     { gte: new Date(now.getTime() + 15 * MINUTE), lte: new Date(now.getTime() + 24 * HOUR) },
      // Someone who booked just now already has the confirmation.
      createdAt:     { lte: new Date(now.getTime() - 2 * HOUR) },
    },
    select: { id: true, bookingId: true, userId: true, type: true, startTime: true, reminderSentAt: true },
    orderBy: { startTime: 'asc' },
    take: 500,
  })

  let sent = 0
  for (const booking of due) {
    if (booking.reminderSentAt) continue
    const mark = await prisma.booking.updateMany({
      where: {
        id:        booking.id,
        status:    'confirmed',
        startTime: booking.startTime,
        OR: [{ reminderSentAt: null }, { reminderSentAt: { isSet: false } }],
      },
      data: { reminderSentAt: now },
    })
    if (mark.count !== 1) continue
    try {
      await send(booking)
      sent += 1
    } catch (error) {
      console.error('[Reminder] failed:', booking.bookingId, error?.message)
      await prisma.booking.updateMany({ where: { id: booking.id }, data: { reminderSentAt: null } })
    }
  }
  return sent
}
