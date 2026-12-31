// src/lib/utils/placeInput.js
//
// Checks shared by "add" and "edit" for hospitals and labs.

import { validateEmail } from './validators'

/** Mobile, landline (040-2345 6789) or toll-free (1800 …) numbers. */
export function isContactPhone(value) {
  const text = String(value || '').trim()
  const digits = text.replace(/\D/g, '')
  return /^[+\d\s()/-]+$/.test(text) && digits.length >= 8 && digits.length <= 13
}

export function placeInputError(body, { nameRequired = false } = {}) {
  if (nameRequired || body.name !== undefined) {
    if (typeof body.name !== 'string' || body.name.trim().length < 2) return 'Name is required'
  }
  if (body.contactPhone && !isContactPhone(body.contactPhone)) return 'Enter a valid contact phone number'
  if (body.contactEmail && !validateEmail(body.contactEmail)) return 'Enter a valid contact email address'

  const fee = body.platformFeePercent
  if (fee !== undefined && fee !== null && fee !== '') {
    const n = Number(fee)
    if (!Number.isFinite(n) || n < 0 || n > 100) return 'Platform fee must be between 0 and 100%'
  }

  const at = body.location
  if (at?.lat !== undefined && at?.lng !== undefined) {
    const lat = Number(at.lat)
    const lng = Number(at.lng)
    if (!(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) return 'Location is not valid'
  }
  return null
}

/** The fee typed in (0 is a real answer), or the platform default. */
export const feeOrDefault = (fee, fallback) =>
  fee === undefined || fee === null || fee === '' ? fallback : Number(fee)
