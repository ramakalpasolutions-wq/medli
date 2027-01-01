// src/lib/services/meet-link.service.js

import { prisma } from '../prisma.js'
import { withLock } from '../lock.js'
import { sendEmail } from '../utils/nodemailer.js'
import { meetLinkTemplate } from '../emailTemplates.js'
import { createMeetRoom } from './google-meet.service.js'

const needsLink = (b) => b?.type === 'online' && b.status === 'confirmed' && b.paymentStatus === 'paid' && !b.meetLink

/**
 * The video link of a confirmed, paid online visit, made now if it has none.
 * Returns null when the booking should not have one. Safe to call from
 * everywhere at once: a booking gets one link and one email.
 */
export async function ensureMeetLink(bookingId) {
  const first = await prisma.booking.findUnique({ where: { id: bookingId } })
  if (!needsLink(first)) return first?.type === 'online' && first.status === 'confirmed' ? first.meetLink : null

  const { booking, made } = await withLock(`meet:${bookingId}`, async () => {
    const fresh = await prisma.booking.findUnique({ where: { id: bookingId } })
    if (!needsLink(fresh)) return { booking: fresh, made: false }
    const { meetLink } = await createMeetRoom()
    return {
      booking: await prisma.booking.update({ where: { id: bookingId }, data: { meetLink } }),
      made: true,
    }
  })

  if (made) {
    console.log(`[Meet] Link created for ${booking.bookingId}`)
    await emailLink(booking).catch((error) => console.error('[Meet] Link email failed:', error?.message))
  }
  return booking?.status === 'confirmed' ? booking.meetLink : null
}

async function emailLink(booking) {
  const [patient, doctor, hospital] = await Promise.all([
    prisma.user.findUnique({ where: { id: booking.userId }, select: { name: true, email: true } }),
    booking.doctorId ? prisma.doctor.findUnique({ where: { id: booking.doctorId }, select: { name: true } }) : null,
    booking.hospitalId ? prisma.hospital.findUnique({ where: { id: booking.hospitalId }, select: { name: true } }) : null,
  ])
  if (!patient?.email) return

  const site = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '')
  const mail = meetLinkTemplate({
    patientName:  patient.name || 'there',
    bookingId:    booking.bookingId,
    doctorName:   doctor?.name || '',
    hospitalName: hospital?.name || '',
    startTime:    new Date(booking.startTime).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }),
    meetLink:     booking.meetLink,
    totalAmount:  booking.totalAmount,
    bookingUrl:   site ? `${site}/user/bookings/${booking.id}` : '',
  })
  const result = await sendEmail({ to: patient.email, subject: mail.subject, html: mail.html, text: mail.text })
  await prisma.notificationLog.create({
    data: {
      userId:    booking.userId,
      channel:   'email',
      template:  'meet_link',
      variables: { bookingId: booking.bookingId },
      status:    result?.success === false ? 'failed' : 'sent',
    },
  }).catch(() => {})
}
