#!/usr/bin/env node
// End-to-end test of the online consultation flow, against the TEST env.
//
//   npm run dev:test        (terminal 1)
//   npm run worker:test     (terminal 2)
//   npm run test:online     (terminal 3)
//
// Cashfree is simulated: the payment record is written directly and a
// correctly signed webhook is sent, exactly as Cashfree would. Run only
// through scripts/with-test-env.mjs (npm run test:online), which refuses
// to start unless DB/Redis/Cashfree are all test/sandbox.

import crypto from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { Queue } from 'bullmq'
import Redis from 'ioredis'

if (!/medli_test|test/.test(/\/([^/?]+)\?/.exec(process.env.DATABASE_URL || '')?.[1] || '')) {
  console.error('Refusing: not a test database. Use `npm run test:online`.')
  process.exit(1)
}

const BASE = `http://localhost:${process.env.APP_PORT || 3100}`
const OTP = '123456' // MSG91_BYPASS in .env.test
const prisma = new PrismaClient()
const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null })
const meetQueue = new Queue('meet', { connection: redis })
const emailQueue = new Queue('email', { connection: redis })

let passed = 0
let failed = 0
const check = (name, ok, detail = '') => {
  ok ? passed++ : failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}
const info = (msg) => console.log(`      ${msg}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function api(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  return { status: res.status, json }
}

async function loginByOtp(phone) {
  await api('POST', '/api/auth/otp/send', { body: { phone } })
  const r = await api('POST', '/api/auth/otp/verify', { body: { phone, otp: OTP, purpose: 'login' } })
  if (!r.json?.data?.accessToken) throw new Error(`login failed for ${phone}: ${JSON.stringify(r.json)}`)
  return { token: r.json.data.accessToken, user: r.json.data.user }
}

function signWebhook(rawBody) {
  const ts = String(Math.floor(Date.now() / 1000))
  const sig = crypto.createHmac('sha256', process.env.CASHFREE_SECRET_KEY).update(ts + rawBody).digest('base64')
  return { 'x-webhook-timestamp': ts, 'x-webhook-signature': sig }
}

// Simulate create-order + a Cashfree payment webhook for a booking.
async function payViaWebhook(booking, { status = 'SUCCESS', amount } = {}) {
  const orderId = `MEDLI_TEST_${booking.id}_${Date.now()}`
  await prisma.payment.create({
    data: {
      bookingId: booking.id,
      userId: booking.userId,
      cashfreeOrderId: orderId,
      amount: booking.totalAmount,
      status: 'created',
    },
  })
  await prisma.booking.update({
    where: { id: booking.id },
    data: { cashfreeOrderId: orderId, status: booking.status === 'created' ? 'pending_payment' : booking.status },
  })
  const raw = JSON.stringify({
    type: status === 'SUCCESS' ? 'PAYMENT_SUCCESS_WEBHOOK' : 'PAYMENT_FAILED_WEBHOOK',
    data: {
      order: { order_id: orderId, order_amount: booking.totalAmount, order_status: status === 'SUCCESS' ? 'PAID' : 'ACTIVE' },
      payment: {
        cf_payment_id: Math.floor(Math.random() * 1e9),
        payment_status: status,
        payment_amount: amount ?? booking.totalAmount,
        payment_group: 'upi',
      },
    },
  })
  const r = await api('POST', '/api/payments/cashfree-webhook', { body: raw, headers: signWebhook(raw) })
  return { ...r, orderId, raw }
}

// First free slot for a doctor in the next 7 days (IST), optionally skipping some.
async function findFreeSlot(doctorId, token, skip = []) {
  for (let d = 1; d <= 7; d++) {
    const date = new Date(Date.now() + d * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
    const r = await api('GET', `/api/doctors/${doctorId}/slots?date=${date}`, { token })
    const slots = (r.json?.data?.hourBlocks || []).flatMap((h) => h.slots)
    const free = slots.find((s) => s.slotStatus === 'available' && !skip.includes(`${date}T${s.startTime}`))
    if (free) return { date, slot: free.startTime, startTime: `${date}T${free.startTime}:00+05:30`, endTime: `${date}T${free.endTime}:00+05:30` }
  }
  return null
}

const book = (token, doctorId, startTime) =>
  api('POST', '/api/bookings', { token, body: { type: 'online', doctorId, startTime, patientType: 'self' } })

const bookingFrom = (r) => r.json?.data?.booking || r.json?.data

async function waitForJob(queue, jobId, ms = 25000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const job = await queue.getJob(jobId)
    if (job) {
      const state = await job.getState()
      if (state === 'completed' || (state === 'failed' && job.attemptsMade >= (job.opts.attempts || 1))) return { job, state }
      if (state === 'failed' || state === 'delayed') {
        // Retries back off; one failed attempt is enough to read the reason.
        if (job.failedReason) return { job, state }
      }
    }
    await sleep(500)
  }
  const job = await queue.getJob(jobId)
  return { job, state: job ? await job.getState() : 'missing' }
}

// ─────────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`Testing ${BASE} (db: ${/\/([^/?]+)\?/.exec(process.env.DATABASE_URL)[1]})\n`)

  // ── 1. Sign-up needs a verified OTP ─────────────────────────────────────
  console.log('— Sign-up')
  const newPhone = `98${String(Date.now()).slice(-8)}`
  const noProof = await api('POST', '/api/auth/register', {
    body: { name: 'Test Patient', phone: newPhone, password: 'Password@123', agreedToTerms: true },
  })
  check('register without OTP is refused', noProof.status === 400, noProof.json?.error)
  await api('POST', '/api/auth/otp/send', { body: { phone: newPhone } })
  await api('POST', '/api/auth/otp/verify', { body: { phone: newPhone, otp: OTP, purpose: 'verify_only' } })
  const withProof = await api('POST', '/api/auth/register', {
    body: { name: 'Test Patient', phone: newPhone, password: 'Password@123', agreedToTerms: true },
  })
  check('register after OTP succeeds', withProof.status === 201, withProof.json?.error)

  // ── 2. Logins ──────────────────────────────────────────────────────────
  console.log('\n— Logins')
  const patient1 = await loginByOtp('9100000001')
  const patient2 = await loginByOtp('9100000002')
  check('patient logs in by OTP', Boolean(patient1.token))

  const doctors = await prisma.doctor.findMany({
    where: { consultationTypes: { has: 'online' }, isActive: true, userId: { not: null } },
    orderBy: { createdAt: 'asc' },
  })
  const doctor = doctors.find((d) => d.availability?.length) || doctors[0]
  const otherDoctor = doctors.find((d) => d.id !== doctor.id)
  const docUser = await prisma.user.findUnique({ where: { id: doctor.userId } })
  const otherDocUser = otherDoctor && (await prisma.user.findUnique({ where: { id: otherDoctor.userId } }))
  const doctorLogin = await loginByOtp(docUser.phone)
  const otherDoctorLogin = otherDocUser && (await loginByOtp(otherDocUser.phone))
  check('doctor logs in by OTP', Boolean(doctorLogin.token), doctor.name)

  // ── 3. Doctor without "online" can't be booked online ──────────────────
  console.log('\n— Booking rules')
  if (otherDoctor) {
    await prisma.doctor.update({ where: { id: otherDoctor.id }, data: { consultationTypes: ['offline'] } })
    const s = await findFreeSlot(otherDoctor.id, patient1.token)
    const r = s ? await book(patient1.token, otherDoctor.id, s.startTime) : { status: 0, json: {} }
    check('online booking refused for offline-only doctor', r.status >= 400, r.json?.error || r.json?.message)
    await prisma.doctor.update({ where: { id: otherDoctor.id }, data: { consultationTypes: otherDoctor.consultationTypes } })
  }

  // ── 4. Book + pay an online consultation ───────────────────────────────
  console.log('\n— Online consultation: book and pay')
  const slotA = await findFreeSlot(doctor.id, patient1.token)
  if (!slotA) throw new Error('No free slot found in the next 7 days for ' + doctor.name)
  info(`slot ${slotA.date} ${slotA.slot} IST with ${doctor.name}`)
  const created = await book(patient1.token, doctor.id, slotA.startTime)
  const bookingA = bookingFrom(created)
  check('online booking created', created.status < 300 && Boolean(bookingA?.id), created.json?.error)
  info(`booking ${bookingA?.bookingId}, total ₹${bookingA?.totalAmount}`)

  const order = await api('POST', '/api/payments/create-order', { token: patient1.token, body: { bookingId: bookingA.id } })
  info(`create-order with placeholder sandbox keys → ${order.status} ${order.json?.error || ''}`.trim())

  const bad = await api('POST', '/api/payments/cashfree-webhook', {
    body: '{"data":{}}',
    headers: { 'x-webhook-timestamp': '1', 'x-webhook-signature': 'forged' },
  })
  check('webhook with a forged signature is rejected', bad.status === 401)

  const dbA0 = await prisma.booking.findUnique({ where: { id: bookingA.id } })
  const low = await payViaWebhook(dbA0, { amount: 1 })
  const afterLow = await prisma.booking.findUnique({ where: { id: bookingA.id } })
  check('underpaid webhook does not confirm', afterLow.status !== 'confirmed', `status=${afterLow.status}`)

  const paid = await payViaWebhook(afterLow)
  check('signed payment webhook accepted', paid.status === 200, JSON.stringify(paid.json))
  const dbA = await prisma.booking.findUnique({ where: { id: bookingA.id } })
  check('booking confirmed and paid', dbA.status === 'confirmed' && dbA.paymentStatus === 'paid', `${dbA.status}/${dbA.paymentStatus}`)

  const again = await api('POST', '/api/payments/cashfree-webhook', { body: paid.raw, headers: signWebhook(paid.raw) })
  const dbA2 = await prisma.booking.findUnique({ where: { id: bookingA.id } })
  check('duplicate webhook is harmless', again.status === 200 && dbA2.status === 'confirmed')

  // ── 5. Meet link job ──────────────────────────────────────────────────
  console.log('\n— Google Meet link')
  const emailJob = await emailQueue.getJob(`booking-confirmed-email-${dbA.bookingId}`)
  check('confirmation email queued by webhook', Boolean(emailJob))

  const meetJob = await meetQueue.getJob(`meet-${dbA.id}`)
  check('Meet link job queued on confirmation', Boolean(meetJob))
  const { job, state } = await waitForJob(meetQueue, `meet-${dbA.id}`)
  const dbA3 = await prisma.booking.findUnique({ where: { id: bookingA.id } })
  if (dbA3.meetLink) {
    check('worker created a Meet link', /^https:\/\/meet\.google\.com\//.test(dbA3.meetLink), dbA3.meetLink)
  } else {
    check('worker picked up the Meet job', ['failed', 'delayed', 'completed'].includes(state), `state=${state}`)
    info(`no link yet — worker said: ${job?.failedReason || job?.returnvalue?.skipped || '(nothing)'}`)
  }

  const linkPatient = await api('GET', `/api/bookings/${dbA.id}/meet-link`, { token: patient1.token })
  check('patient can request the Meet link', dbA3.meetLink ? linkPatient.status === 200 : linkPatient.status === 404, `${linkPatient.status} ${linkPatient.json?.error || ''}`)
  const linkDoctor = await api('GET', `/api/bookings/${dbA.id}/meet-link`, { token: doctorLogin.token })
  check("booking's doctor can request the Meet link", linkDoctor.status !== 403, `${linkDoctor.status}`)
  if (otherDoctorLogin) {
    const linkOther = await api('GET', `/api/bookings/${dbA.id}/meet-link`, { token: otherDoctorLogin.token })
    check('a different doctor is refused', linkOther.status === 403, `${linkOther.status}`)
  }
  const linkStranger = await api('GET', `/api/bookings/${dbA.id}/meet-link`, { token: patient2.token })
  check('another patient is refused', linkStranger.status === 403, `${linkStranger.status}`)

  // ── 6. Slot picker shows the paid slot as booked (IST fix) ─────────────
  console.log('\n— Slot picker')
  const slotsAfter = await api('GET', `/api/doctors/${doctor.id}/slots?date=${slotA.date}`, { token: patient2.token })
  const shown = (slotsAfter.json?.data?.hourBlocks || []).flatMap((h) => h.slots).find((s) => s.startTime === slotA.slot)
  check('paid slot shows as booked', shown && shown.slotStatus !== 'available', `slotStatus=${shown?.slotStatus}`)

  // ── 7. Late payment for a slot someone else took ───────────────────────
  console.log('\n— Late payment / double booking')
  const slotB = await findFreeSlot(doctor.id, patient2.token, [`${slotA.date}T${slotA.slot}`])
  const lateRes = await book(patient2.token, doctor.id, slotB.startTime)
  const late = bookingFrom(lateRes)
  check('patient 2 holds a slot', lateRes.status < 300 && Boolean(late?.id), lateRes.json?.error)
  // Let the 15-minute hold expire.
  await prisma.booking.update({ where: { id: late.id }, data: { createdAt: new Date(Date.now() - 20 * 60000), status: 'pending_payment' } })
  const winnerRes = await book(patient1.token, doctor.id, slotB.startTime)
  const winner = bookingFrom(winnerRes)
  check('after hold expires, patient 1 can book the same slot', winnerRes.status < 300 && Boolean(winner?.id), winnerRes.json?.error)
  await payViaWebhook(await prisma.booking.findUnique({ where: { id: winner.id } }))
  const lateOrder = await api('POST', '/api/payments/create-order', { token: patient2.token, body: { bookingId: late.id } })
  check('patient 2 can no longer start payment', lateOrder.status === 409, `${lateOrder.status} ${lateOrder.json?.error || ''}`)
  const latePay = await payViaWebhook(await prisma.booking.findUnique({ where: { id: late.id } }))
  const lateAfter = await prisma.booking.findUnique({ where: { id: late.id } })
  const winnerAfter = await prisma.booking.findUnique({ where: { id: winner.id } })
  check('late payment is NOT confirmed (cancelled instead)', lateAfter.status === 'cancelled', `${lateAfter.status}/${lateAfter.paymentStatus}`)
  check('the first payer keeps the slot', winnerAfter.status === 'confirmed')
  const refund = await prisma.refund.findFirst({ where: { bookingId: late.id } })
  info(`late payer refund: ${refund ? `${refund.status} ₹${refund.refundAmount} (${refund.refundPercent}%)` : 'none created'} — webhook said ${JSON.stringify(latePay.json)}`)
  check('full refund recorded for late payer', Boolean(refund) && refund.refundPercent === 100, refund ? refund.status : 'no refund row (Cashfree sandbox keys needed)')

  // ── 8. Reschedule and cancel ───────────────────────────────────────────
  console.log('\n— Reschedule / cancel')
  const slotC = await findFreeSlot(doctor.id, patient1.token, [`${slotA.date}T${slotA.slot}`, `${slotB.date}T${slotB.slot}`])
  const resch = await api('POST', `/api/bookings/${dbA.id}/reschedule`, { token: patient1.token, body: { startTime: slotC.startTime, endTime: slotC.endTime } })
  check('online booking can be rescheduled', resch.status === 200, `${resch.status} ${resch.json?.error || ''}`)
  const cancel = await api('POST', `/api/bookings/${winner.id}/cancel`, { token: patient1.token, body: { reason: 'test' } })
  check('online booking can be cancelled', cancel.status === 200, `${cancel.status} ${cancel.json?.error || ''}`)

  console.log(`\n${passed} passed, ${failed} failed`)
}

main()
  .catch((e) => {
    console.error('\nTest crashed:', e.message)
    failed++
  })
  .finally(async () => {
    await meetQueue.close()
    await emailQueue.close()
    await redis.quit()
    await prisma.$disconnect()
    process.exit(failed ? 1 : 0)
  })
