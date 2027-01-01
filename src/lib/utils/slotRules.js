// src/lib/utils/slotRules.js
//
// When a doctor or lab can be booked. Used by the server to check a booking and
// by the website to offer only times the server will accept. No database here.

const IST_OFFSET_MS = 330 * 60 * 1000

/** How far ahead a visit or test can be booked. */
export const MAX_DAYS_AHEAD = 90

const DEFAULT_LAB_HOURS = { startTime: '06:00', endTime: '21:00' }
export const LAB_SLOT_MINUTES = 30

const toMinutes = (time) => {
  const [h, m] = String(time || '').split(':').map(Number)
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN
}
const toTime = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** "YYYY-MM-DD" in India. */
export function istDate(value = new Date()) {
  return new Date(new Date(value).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)
}

/** Day, weekday (0 = Sunday) and minutes after midnight, in India. */
export function istParts(value) {
  const d = new Date(new Date(value).getTime() + IST_OFFSET_MS)
  return {
    date:      d.toISOString().slice(0, 10),
    dayOfWeek: d.getUTCDay(),
    minutes:   d.getUTCHours() * 60 + d.getUTCMinutes(),
    onMinute:  d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0,
  }
}

const weekday = (date) => new Date(`${date}T00:00:00.000Z`).getUTCDay()

/** Why nothing can be booked at this moment, or null. */
export function bookingTimeError(start, now = new Date()) {
  const time = new Date(start).getTime()
  if (Number.isNaN(time)) return 'Choose a valid date and time'
  if (time <= now.getTime()) return 'Booking time must be in the future'
  if (time > now.getTime() + MAX_DAYS_AHEAD * 86400000) {
    return `Bookings can be made up to ${MAX_DAYS_AHEAD} days ahead`
  }
  return null
}

/**
 * Every slot a doctor works on a date, leave taken out:
 * { leave: reason | null, slots: [{ startTime, endTime }] }
 */
export function doctorSlots(doctor, date) {
  const off = (doctor?.exceptions || []).filter(
    (ex) => !ex.available && new Date(ex.date).toISOString().slice(0, 10) === date
  )
  const fullDay = off.find((ex) => !ex.startTime && !ex.endTime)
  if (fullDay) return { leave: fullDay.reason || 'Doctor unavailable', slots: [] }

  const away = off
    .filter((ex) => ex.startTime && ex.endTime)
    .map((ex) => [toMinutes(ex.startTime), toMinutes(ex.endTime)])

  const slots = new Map()
  for (const hours of doctor?.availability || []) {
    if (hours.dayOfWeek !== weekday(date)) continue
    const length = hours.slotDuration || 10
    const end = toMinutes(hours.endTime)
    for (let m = toMinutes(hours.startTime); m + length <= end; m += length) {
      if (away.some(([from, to]) => m < to && m + length > from)) continue
      slots.set(m, { startTime: toTime(m), endTime: toTime(m + length) })
    }
  }
  return {
    leave: null,
    slots: [...slots.entries()].sort((a, b) => a[0] - b[0]).map(([, slot]) => slot),
  }
}

/** The doctor's slot that starts at `start`: { endTime: Date } or { error }. */
export function findDoctorSlot(doctor, start) {
  const at = istParts(start)
  const { leave, slots } = doctorSlots(doctor, at.date)
  if (leave) return { error: 'The doctor is on leave that day. Choose another date.' }

  const slot = at.onMinute && slots.find((s) => s.startTime === toTime(at.minutes))
  if (!slot) return { error: 'The doctor is not available at that time. Choose one of the listed slots.' }

  return { endTime: new Date(`${at.date}T${slot.endTime}:00+05:30`) }
}

/** The lab's hours on a date for walk-in or home collection: [{ startTime, endTime }]. */
export function labHours(lab, collectionType, date) {
  const all = (collectionType === 'home' ? lab?.homeCollection?.slots : lab?.walkInSlots) || []
  if (!all.length) return [DEFAULT_LAB_HOURS]
  return all.filter((s) => s.dayOfWeek === weekday(date))
}

/** Start times a patient can choose on a date, leaving out times already past. */
export function labTimes(lab, collectionType, date, now = new Date()) {
  const times = new Set()
  for (const { startTime, endTime } of labHours(lab, collectionType, date)) {
    for (let m = toMinutes(startTime); m < toMinutes(endTime); m += LAB_SLOT_MINUTES) {
      if (new Date(`${date}T${toTime(m)}:00+05:30`) > now) times.add(toTime(m))
    }
  }
  return [...times].sort()
}

/** Why the lab can't take this booking time, or null. */
export function labTimeError(lab, collectionType, start) {
  const { date, minutes } = istParts(start)
  const hours = labHours(lab, collectionType, date)
  const what = collectionType === 'home' ? 'collect samples at home' : 'open'
  if (!hours.length) return `The lab does not ${what} on that day. Choose another date.`

  const inside = hours.some((h) => minutes >= toMinutes(h.startTime) && minutes < toMinutes(h.endTime))
  if (inside) return null
  const list = hours.map((h) => `${h.startTime}–${h.endTime}`).join(', ')
  return `The lab is not available at that time. Hours that day: ${list}`
}

const plain = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** Why the lab can't collect at this address, or null. */
export function homeAreaError(lab, address) {
  const areas = (lab?.homeCollection?.areaCoverage || []).filter((a) => plain(a))
  if (!areas.length) return null
  const where = ` ${plain([address?.line1, address?.city, address?.pinCode].join(' '))} `
  if (areas.some((area) => where.includes(` ${plain(area)} `))) return null
  return `This lab collects samples only in: ${areas.join(', ')}. Include the area in the address.`
}

/** A clean home collection address, or { error }. */
export function cleanCollectionAddress(input) {
  const text = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, 300) : '')
  const address = {
    line1:   text(input?.line1),
    city:    text(input?.city),
    state:   text(input?.state) || null,
    pinCode: text(input?.pinCode ?? input?.pincode) || null,
  }
  if (!address.line1 || !address.city) return { error: 'Street address and city are required for home collection' }
  if (address.pinCode && !/^[1-9]\d{5}$/.test(address.pinCode)) return { error: 'PIN code must be 6 digits' }
  return { address }
}
