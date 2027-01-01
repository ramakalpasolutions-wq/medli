// src/lib/utils/familyInput.js

import { validatePhone, sanitizePhone } from './validators'

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

/** Checked family member fields, or { error }. Only the fields that were sent. */
export function parseFamilyMember(body = {}) {
  const name = text(body.name, 100)
  if (!name) return { error: 'Name is required' }
  const data = { name }

  if (body.age !== undefined) {
    const age = body.age === '' || body.age === null ? null : Number(body.age)
    if (age !== null && (!Number.isInteger(age) || age < 0 || age > 120)) return { error: 'Age must be 0 to 120' }
    data.age = age
  }
  if (body.phone !== undefined) {
    const phone = body.phone ? sanitizePhone(String(body.phone)) : ''
    if (body.phone && !validatePhone(phone)) return { error: 'Enter a valid 10-digit phone number' }
    data.phone = phone || null
  }
  for (const [key, max] of [['relation', 40], ['gender', 20], ['bloodGroup', 10], ['notes', 500]]) {
    if (body[key] !== undefined) data[key] = text(body[key], max) || null
  }
  return { data }
}
