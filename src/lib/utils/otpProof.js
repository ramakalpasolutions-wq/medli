// src/lib/utils/otpProof.js
//
// Short-lived proof that a phone/email passed OTP verification.
// Set by /api/auth/otp/verify (purpose: verify_only), checked and
// consumed by /api/auth/register so nobody can sign up with a
// phone or email they don't own.

import cache from '../cache.js'

const PROOF_TTL_SEC = 15 * 60

const phoneKey = (phone) =>
  `otp:verified:phone:${String(phone || '').replace(/\D/g, '').slice(-10)}`

const emailKey = (email) =>
  `otp:verified:email:${String(email || '').trim().toLowerCase()}`

export async function markOtpVerified({ phone, email }) {
  if (phone) await cache.set(phoneKey(phone), '1', PROOF_TTL_SEC)
  else if (email) await cache.set(emailKey(email), '1', PROOF_TTL_SEC)
}

export async function hasPhoneProof(phone) {
  return Boolean(phone) && Boolean(await cache.get(phoneKey(phone)))
}

export async function hasEmailProof(email) {
  return Boolean(email) && Boolean(await cache.get(emailKey(email)))
}

export async function clearOtpProof({ phone, email }) {
  if (phone) await cache.del(phoneKey(phone))
  if (email) await cache.del(emailKey(email))
}
