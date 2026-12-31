// src/lib/utils/doctorInput.js
import { sanitizeInput } from './validators'
import { HttpError } from './httpError'

const bad = (message) => { throw new HttpError(400, message, 'VALIDATION_ERROR') }
const list = (v) => (Array.isArray(v) ? v : []).map((x) => sanitizeInput(x, 100)).filter(Boolean)

/** Checked doctor profile fields. Only what was sent is returned. */
export function readDoctorInput(body, { adding = false } = {}) {
  const data = {}
  if (adding || body.name !== undefined) {
    data.name = sanitizeInput(body.name, 100)
    if (data.name.length < 2) bad('Doctor name is required')
  }
  if (body.specialization !== undefined) data.specialization = list(body.specialization)
  if (body.qualifications !== undefined) data.qualifications = list(body.qualifications)
  if (body.experience !== undefined) {
    const years = Number(body.experience || 0)
    if (!Number.isFinite(years) || years < 0 || years > 80) bad('Experience must be 0 to 80 years')
    data.experience = Math.round(years)
  }
  if (body.consultationTypes !== undefined) {
    data.consultationTypes = list(body.consultationTypes)
    if (data.consultationTypes.some((t) => !['offline', 'online'].includes(t))) bad('Consultation type is not valid')
  }
  if (body.consultationFee !== undefined) {
    const fee = (v) => {
      const n = Number(v || 0)
      if (!Number.isFinite(n) || n < 0 || n > 1000000) bad('Consultation fee must be ₹0 or more')
      return n
    }
    data.consultationFee = { online: fee(body.consultationFee?.online), offline: fee(body.consultationFee?.offline) }
  }
  return data
}
