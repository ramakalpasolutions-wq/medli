const { Queue, Worker } = require('bullmq')
const http = require('http')
const Redis = require('ioredis')
const path = require('path')

require('dotenv').config({ path: path.join(__dirname, '../.env.local') })
require('dotenv').config({ path: path.join(__dirname, '../.env') })

async function loadModules() {
  const { sendSMS } = await import('../src/lib/utils/msg91.js')
  const { sendEmail } = await import('../src/lib/utils/nodemailer.js')
  const {
    welcome,
    otp,
    bookingConfirmed,
    bookingCancelled,
    bookingRescheduled,
    bookingReminder,
    refundProcessed,
    settlementDone,
    labReportReady,
  } = await import('../src/lib/utils/emailTemplates.js')
  const { sendPushToTokens, sendPushToTopic } = await import('../src/lib/utils/firebase.js')
  const { meetLinkTemplate } = await import('../src/lib/emailTemplates.js')
  const { createConsultationEvent } = await import('../src/lib/services/meet.service.js')
  const { processRefund } = await import('../src/lib/services/refund.service.js')
  const { processSettlement } = await import('../src/lib/services/settlement.service.js')
  const { sendDueReminders } = await import('../src/lib/services/reminder.service.js')
  const prismaModule = await import('../src/lib/prisma.js')

  const prisma = prismaModule.prisma || prismaModule.default

  // Importing this module starts the WhatsApp worker (it creates its own
  // BullMQ Worker on the 'whatsapp' queue).
  const { whatsappWorker } = await import('../src/workers/whatsapp.worker.js')

  return {
    sendSMS,
    sendEmail,
    templates: {
      welcome,
      otp,
      bookingConfirmed,
      bookingCancelled,
      bookingRescheduled,
      bookingReminder,
      refundProcessed,
      settlementDone,
      labReportReady,
    },
    sendPushToTokens,
    sendPushToTopic,
    createConsultationEvent,
    processRefund,
    processSettlement,
    prisma,
    whatsappWorker,
    meetLinkTemplate,
    sendDueReminders,
  }
}

const connection = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
})

connection.on('connect', () => console.log('[Worker] Redis connected'))
connection.on('error', (err) => console.error('[Worker] Redis error:', err.message))

function formatIst(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

async function logNotification(
  prisma,
  { userId, channel, template, variables, status, providerResponse }
) {
  try {
    await prisma.notificationLog.create({
      data: {
        userId: userId || null,
        channel,
        template: template || null,
        variables: variables || null,
        status,
        providerResponse: providerResponse || null,
      },
    })
  } catch (err) {
    console.error('[Worker] NotificationLog failed:', err.message)
  }
}

/*
 * Push a booking confirmation / cancellation to the staff who own it:
 *   hospital / online -> Hospital.adminUserId + Doctor.userId
 *   lab               -> Lab.adminUserId
 */
async function sendStaffBookingPush(prisma, sendPushToTokens, job) {
  const { bookingId } = job.data
  if (!bookingId) return

  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      bookingId: true,
      type: true,
      patientName: true,
      startTime: true,
      hospitalId: true,
      doctorId: true,
      labId: true,
    },
  })
  if (!booking) return

  const recipientIds = new Set()

  if (booking.type === 'lab' && booking.labId) {
    const lab = await prisma.lab.findUnique({
      where: { id: booking.labId },
      select: { adminUserId: true },
    })
    if (lab?.adminUserId) recipientIds.add(lab.adminUserId)
  }

  if (booking.type !== 'lab') {
    if (booking.hospitalId) {
      const hospital = await prisma.hospital.findUnique({
        where: { id: booking.hospitalId },
        select: { adminUserId: true },
      })
      if (hospital?.adminUserId) recipientIds.add(hospital.adminUserId)
    }
    if (booking.doctorId) {
      const doctor = await prisma.doctor.findUnique({
        where: { id: booking.doctorId },
        select: { userId: true },
      })
      if (doctor?.userId) recipientIds.add(doctor.userId)
    }
  }

  if (recipientIds.size === 0) return

  const confirmed = job.name === 'staff_booking_confirmed'
  const type = confirmed ? 'booking_confirmed' : 'booking_cancelled'
  const who = booking.patientName || 'A patient'
  const when = formatIst(booking.startTime)
  const title = confirmed ? 'New booking confirmed' : 'Booking cancelled'
  const body = `${who} · ${booking.bookingId}${when ? ` · ${when}` : ''}`
  const data = { bookingId: booking.id, bookingRef: booking.bookingId, type }

  for (const userId of recipientIds) {
    const u = await prisma.user.findUnique({
      where: { id: userId },
      select: { devices: true },
    })
    const tokens = (u?.devices || []).map((d) => d.token).filter(Boolean)
    if (tokens.length === 0) continue

    try {
      await sendPushToTokens({ tokens, title, body, data })
      await logNotification(prisma, {
        userId,
        channel: 'push',
        template: job.name,
        status: 'sent',
      })
    } catch (err) {
      // One staff member's failure must not block the others.
      await logNotification(prisma, {
        userId,
        channel: 'push',
        template: job.name,
        status: 'failed',
        providerResponse: { error: err.message },
      })
    }
  }
}

async function startWorkers() {
  const modules = await loadModules()

  const {
    sendSMS,
    sendEmail,
    templates,
    sendPushToTokens,
    sendPushToTopic,
    createConsultationEvent,
    processRefund,
    processSettlement,
    prisma,
    meetLinkTemplate,
    sendDueReminders,
  } = modules

  const smsWorker = new Worker(
    'sms',
    async (job) => {
      const {
        userId,
        phone,
        bookingId,
        otp: otpCode,
        templateId,
        variables,
      } = job.data

      let userPhone = phone
      if (userId && !phone) {
        const u = await prisma.user.findUnique({
          where: { id: userId },
          select: { phone: true },
        })
        userPhone = u?.phone
      }

      if (!userPhone) {
        console.warn('[SMS] No phone for job', job.name)
        return
      }

      // Each SMS type needs its own DLT-approved MSG91 template. Never fall
      // back to the OTP template: that sends patients a blank "OTP" text.
      const d = job.data
      const SMS_TEMPLATES = {
        send_otp:            { env: 'MSG91_TEMPLATE_ID_OTP',                 vars: { otp: otpCode } },
        booking_confirmed:   { env: 'MSG91_TEMPLATE_ID_BOOKING',             vars: { bookingId } },
        booking_cancelled:   { env: 'MSG91_TEMPLATE_ID_BOOKING_CANCELLED',   vars: { bookingId, refundAmount: d.refundAmount ?? 0 } },
        booking_rescheduled: { env: 'MSG91_TEMPLATE_ID_BOOKING_RESCHEDULED', vars: { bookingId, newStartTime: formatIst(d.newStartTime) } },
        booking_reminder:    { env: 'MSG91_TEMPLATE_ID_REMINDER',            vars: { bookingId, startTime: formatIst(d.startTime) } },
        refund_processed:    { env: 'MSG91_TEMPLATE_ID_REFUND',              vars: { bookingId, refundNumber: d.refundNumber, refundAmount: d.refundAmount } },
        lab_report_ready:    { env: 'MSG91_TEMPLATE_ID_LAB_REPORT',          vars: { bookingId, labName: d.labName } },
      }

      const preset = SMS_TEMPLATES[job.name]
      const tplId = templateId || (preset && process.env[preset.env]) || null
      const vars = variables || preset?.vars || {}

      if (!tplId) {
        console.warn(
          `[SMS] Skipped ${job.name}: no template configured` +
            (preset ? ` (set ${preset.env})` : ' (job has no templateId)')
        )
        return { skipped: true }
      }

      try {
        const result = await sendSMS({
          phone: userPhone,
          templateId: tplId,
          variables: vars,
        })

        await logNotification(prisma, {
          userId,
          channel: 'sms',
          template: job.name,
          variables: vars,
          status: 'sent',
          providerResponse: result,
        })
      } catch (err) {
        await logNotification(prisma, {
          userId,
          channel: 'sms',
          template: job.name,
          variables: vars,
          status: 'failed',
          providerResponse: { error: err.message },
        })
        throw err
      }
    },
    { connection, concurrency: 5 }
  )

  const emailWorker = new Worker(
    'email',
    async (job) => {
      const {
        userId,
        to: directTo,
        subject: directSubject,
        html: directHtml,
        bookingId,
        refundAmount,
        refundNumber,
        settlementNumber,
        amount,
        entityName,
        utrNumber,
        labName,
      } = job.data

      let emailTo = directTo
      let emailData = { subject: directSubject, html: directHtml }

      if (userId && !directTo) {
        const u = await prisma.user.findUnique({
          where: { id: userId },
          select: { email: true, name: true },
        })

        if (!u?.email) return
        emailTo = u.email

        if (job.name === 'booking_confirmed') {
          const booking = await prisma.booking.findFirst({
            where: { bookingId },
            select: { type: true, startTime: true, totalAmount: true },
          })
          emailData = templates.bookingConfirmed({
            name: u.name,
            bookingId,
            type: booking?.type,
            startTime: booking?.startTime,
            totalAmount: booking?.totalAmount,
          })
        } else if (job.name === 'booking_cancelled') {
          emailData = templates.bookingCancelled({
            name: u.name,
            bookingId,
            refundAmount,
            refundPercent: job.data.refundPercent,
          })
        } else if (job.name === 'booking_reminder') {
          emailData = templates.bookingReminder({
            name: u.name,
            bookingId,
            type: job.data.type,
            startTime: job.data.startTime,
          })
        } else if (job.name === 'booking_rescheduled') {
          emailData = templates.bookingRescheduled({
            name: u.name,
            bookingId,
            newStartTime: job.data.newStartTime,
          })
        } else if (job.name === 'refund_processed') {
          emailData = templates.refundProcessed({
            name: u.name,
            refundNumber,
            refundAmount,
            bookingId,
          })
        } else if (job.name === 'lab_report_ready') {
          emailData = templates.labReportReady({
            name: u.name,
            bookingId,
            labName,
          })
        }
      }

      if (job.name === 'settlement_done') {
        emailData = templates.settlementDone({
          entityName,
          settlementNumber,
          amount,
          utrNumber,
        })
      }

      if (!emailTo) return

      try {
        const result = await sendEmail({
          to: emailTo,
          subject: emailData.subject,
          html: emailData.html,
        })

        await logNotification(prisma, {
          userId,
          channel: 'email',
          template: job.name,
          status: 'sent',
          providerResponse: { messageId: result?.messageId },
        })
      } catch (err) {
        await logNotification(prisma, {
          userId,
          channel: 'email',
          template: job.name,
          status: 'failed',
          providerResponse: { error: err.message },
        })
        throw err
      }
    },
    { connection, concurrency: 10 }
  )

  const pushWorker = new Worker(
    'push',
    async (job) => {
      if (
        job.name === 'staff_booking_confirmed' ||
        job.name === 'staff_booking_cancelled'
      ) {
        await sendStaffBookingPush(prisma, sendPushToTokens, job)
        return
      }

      const { userId, tokens: directTokens, topic, title, body, data } = job.data

      if (topic) {
        await sendPushToTopic({ topic, title, body, data })
        return
      }

      let deviceTokens = directTokens
      if (userId && !directTokens) {
        const u = await prisma.user.findUnique({
          where: { id: userId },
          select: { devices: true },
        })
        deviceTokens = (u?.devices || []).map((d) => d.token)
      }

      if (!deviceTokens || deviceTokens.length === 0) return

      try {
        await sendPushToTokens({ tokens: deviceTokens, title, body, data })

        await logNotification(prisma, {
          userId,
          channel: 'push',
          template: job.name,
          status: 'sent',
        })
      } catch (err) {
        await logNotification(prisma, {
          userId,
          channel: 'push',
          template: job.name,
          status: 'failed',
          providerResponse: { error: err.message },
        })
        throw err
      }
    },
    { connection, concurrency: 20 }
  )

  const meetWorker = new Worker(
    'meet',
    async (job) => {
      const { bookingId } = job.data

      // Always read the booking fresh: it may have been rescheduled,
      // cancelled or already given a link since the job was queued.
      const booking = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: {
          id: true, bookingId: true, type: true, status: true, userId: true,
          doctorId: true, hospitalId: true, startTime: true, endTime: true,
          timezone: true, meetLink: true, totalAmount: true,
        },
      })

      if (!booking || booking.type !== 'online') return { skipped: 'not an online booking' }
      if (booking.status !== 'confirmed') return { skipped: `booking is ${booking.status}` }
      if (booking.meetLink) return { skipped: 'already has a meet link' }

      const [doctor, patient, hospital] = await Promise.all([
        prisma.doctor.findUnique({ where: { id: booking.doctorId }, select: { name: true, userId: true } }),
        prisma.user.findUnique({ where: { id: booking.userId }, select: { name: true, email: true } }),
        booking.hospitalId
          ? prisma.hospital.findUnique({ where: { id: booking.hospitalId }, select: { name: true } })
          : null,
      ])

      let doctorEmail = null
      if (doctor?.userId) {
        const doctorUser = await prisma.user.findUnique({ where: { id: doctor.userId }, select: { email: true } })
        doctorEmail = doctorUser?.email || null
      }
      doctorEmail = doctorEmail || process.env.DEFAULT_DOCTOR_EMAIL || null

      const endTime = booking.endTime || new Date(new Date(booking.startTime).getTime() + 15 * 60 * 1000)

      // Throws on failure, so BullMQ retries (3 attempts, backoff).
      const { meetLink, calendarEventId } = await createConsultationEvent({
        bookingId: booking.bookingId,
        doctorEmail,
        patientEmail: patient?.email || null,
        patientName: patient?.name || 'Patient',
        doctorName: doctor?.name || 'Doctor',
        startTime: booking.startTime,
        endTime,
        timezone: booking.timezone,
      })

      await prisma.booking.update({
        where: { id: booking.id },
        data: { meetLink, calendarEventId },
      })

      console.log(`[Meet Worker] Meet link created for booking ${booking.bookingId}`)

      // Send the link. The Join button in the app works regardless.
      if (patient?.email) {
        try {
          const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '')
          const mail = meetLinkTemplate({
            patientName: patient.name || 'there',
            bookingId: booking.bookingId,
            doctorName: doctor?.name || '',
            hospitalName: hospital?.name || '',
            startTime: formatIst(booking.startTime),
            meetLink,
            totalAmount: booking.totalAmount,
            bookingUrl: appUrl ? `${appUrl}/user/bookings/${booking.id}` : '',
          })
          await sendEmail({ to: patient.email, subject: mail.subject, html: mail.html, text: mail.text })
          await logNotification(prisma, {
            userId: booking.userId, channel: 'email', template: 'meet_link',
            variables: { bookingId: booking.bookingId }, status: 'sent',
          })
        } catch (err) {
          console.error('[Meet Worker] Meet link email failed:', err.message)
        }
      }

      return { meetLink }
    },
    { connection, concurrency: 5 }
  )

  const settlementWorker = new Worker(
    'settlement',
    async (job) => {
      const { entityType, entityId, initiatedBy, periodFrom, periodTo } = job.data

      const settlement = await processSettlement({
        entityType,
        entityId,
        periodFrom,
        periodTo,
        initiatedBy,
        notes: 'Processed via bulk settlement queue',
      })

      console.log(
        `[Settlement Worker] Settlement ${settlement.settlementNumber} status: ${settlement.status}`
      )
      return { settlementId: settlement.id, status: settlement.status }
    },
    { connection, concurrency: 2 }
  )

  const refundWorker = new Worker(
    'refund',
    async (job) => {
      const { bookingId, initiatedBy, reason } = job.data

      console.log(
        `[Refund Worker] Processing refund job ${job.id} for booking ${bookingId}`
      )

      const refund = await processRefund({
        bookingId,
        initiatedBy,
        reason,
      })

      console.log(
        `[Refund Worker] Refund ${refund.refundNumber} status: ${refund.status}`
      )

      return {
        refundId: refund.id,
        refundNumber: refund.refundNumber,
        status: refund.status,
      }
    },
    { connection, concurrency: 2 }
  )

  const workers = [
    { worker: smsWorker, name: 'SMS' },
    { worker: emailWorker, name: 'Email' },
    { worker: pushWorker, name: 'Push' },
    { worker: meetWorker, name: 'Meet' },
    { worker: settlementWorker, name: 'Settlement' },
    { worker: refundWorker, name: 'Refund' },
  ]

  workers.forEach(({ worker, name }) => {
    worker.on('completed', (job) => {
      console.log(`[${name}] Job ${job.id} (${job.name}) completed`)
    })

    worker.on('failed', (job, err) => {
      console.error(
        `[${name}] Job ${job?.id} (${job?.name}) failed [attempt ${job?.attemptsMade}]:`,
        err.message
      )
    })

    worker.on('error', (err) => {
      console.error(`[${name}] Worker error:`, err.message)
    })
  })

  // ── Appointment reminders ────────────────────────────────────────────
  const reminderJobs = { removeOnComplete: 1000, removeOnFail: 1000, attempts: 3, backoff: { type: 'exponential', delay: 30000 } }
  const reminderQueues = ['sms', 'email', 'push'].map((name) => [name, new Queue(name, { connection })])

  const remind = async () => {
    try {
      const sent = await sendDueReminders(async (b) => {
        const when = new Date(b.startTime).getTime()
        const data = { userId: b.userId, bookingId: b.bookingId, type: b.type, startTime: b.startTime }
        for (const [name, queue] of reminderQueues) {
          const extra = name === 'push'
            ? { title: 'Appointment reminder', body: `${b.bookingId} · ${formatIst(b.startTime)}`, data: { bookingId: b.id, type: 'booking_reminder' } }
            : {}
          await queue.add('booking_reminder', { ...data, ...extra }, { ...reminderJobs, jobId: `reminder-${name}-${b.id}-${when}` })
        }
      })
      if (sent) console.log(`[Reminder] ${sent} sent`)
    } catch (err) {
      console.error('[Reminder] check failed:', err.message)
    }
  }
  remind()
  setInterval(remind, 5 * 60 * 1000)

  const server = http.createServer((req, res) => {
    if (req.url === '/health' && req.method === 'GET') {
      const status = {
        status: 'ok',
        timestamp: new Date().toISOString(),
        workers: workers.map(({ name, worker }) => ({
          name,
          isRunning: !worker.closing,
        })),
        redis: connection.status,
      }

      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(status))
      return
    }

    res.writeHead(404)
    res.end()
  })

  const PORT = process.env.WORKER_PORT || 3001
  server.listen(PORT, () => {
    console.log(`[Worker] Health: http://localhost:${PORT}/health`)
  })

  async function gracefulShutdown(signal) {
    console.log(`\n[Worker] ${signal} received. Shutting down...`)
    server.close()

    await Promise.all(
      workers.map(({ worker, name }) =>
        worker.close().then(() => console.log(`[${name}] Closed`))
      )
    )

    await connection.quit()
    await prisma.$disconnect()
    process.exit(0)
  }

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
  process.on('SIGINT', () => gracefulShutdown('SIGINT'))

  console.log('[Worker] All 6 workers started with real processing')
}

startWorkers().catch((err) => {
  console.error('[Worker] Fatal startup error:', err.message)
  process.exit(1)
})
