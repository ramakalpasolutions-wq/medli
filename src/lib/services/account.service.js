// src/lib/services/account.service.js

import { prisma } from '@/lib/prisma'
import { HttpError } from '@/lib/utils/httpError'
import { deleteFromR2, R2Keys } from '@/lib/utils/cloudflare'

/**
 * Delete a patient's account. Everything personal on the account goes, and every
 * device is logged out. Past bookings and invoices stay: hospitals and the tax
 * law need them. The phone number and email can be used for a new account.
 */
export async function deletePatientAccount(userId) {
  const open = await prisma.booking.findFirst({
    where:  { userId, status: 'confirmed', startTime: { gte: new Date() } },
    select: { bookingId: true },
  })
  if (open) {
    throw new HttpError(409, `You have an upcoming booking (${open.bookingId}). Cancel it first, then delete the account.`, 'UPCOMING_BOOKING')
  }
  const refund = await prisma.refund.findFirst({
    where:  { userId, status: { in: ['pending', 'processing', 'failed'] } },
    select: { refundNumber: true },
  })
  if (refund) {
    throw new HttpError(409, `Refund ${refund.refundNumber} is still being processed. You can delete the account once it is complete.`, 'REFUND_PENDING')
  }

  const before = await prisma.user.findUnique({ where: { id: userId }, select: { avatar: true } })

  await prisma.user.update({
    where: { id: userId },
    data: {
      name:          'Deleted user',
      phone:         null,
      email:         null,
      passwordHash:  null,
      avatar:        null,
      bankAccount:   null,
      agreedFromIp:  null,
      devices:       [],
      familyMembers: [],
      isBlocked:     true,
      sessionsValidFrom: new Date(),
    },
  })
  await prisma.supportTicket.updateMany({
    where: { userId },
    data:  { name: 'Deleted user', email: null, phone: null },
  })

  if (before?.avatar) {
    await deleteFromR2(R2Keys.userAvatar(userId)).catch((error) =>
      console.error('[Account] photo not deleted:', error?.message)
    )
  }
}
