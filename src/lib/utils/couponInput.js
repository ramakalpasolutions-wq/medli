// src/lib/utils/couponInput.js
import { prisma } from '@/lib/prisma'
import { sanitizeInput } from './validators'
import { HttpError } from './httpError'

const blank = (v) => v === undefined || v === null || v === ''
const bad = (message) => { throw new HttpError(400, message, 'VALIDATION_ERROR') }

function number(value, label, { min = 0, whole = false } = {}) {
  const n = Number(value)
  if (!Number.isFinite(n) || n < min || (whole && !Number.isInteger(n))) {
    bad(`${label} must be ${whole ? 'a whole number, ' : ''}${min} or more`)
  }
  return n
}

/** A plain date means that whole day in India. */
function day(value, end, label) {
  const plain = /^\d{4}-\d{2}-\d{2}$/.test(String(value))
  const d = new Date(plain ? `${value}T${end ? '23:59:59.999' : '00:00:00.000'}+05:30` : value)
  if (Number.isNaN(d.getTime())) bad(`${label} is not a valid date`)
  return d
}

/** `current` = the saved coupon when editing; leave out when adding. */
export function readCouponInput(body, current = null) {
  const data = {}
  const adding = !current

  if (body.name !== undefined) data.name = sanitizeInput(body.name, 100) || null
  if (body.description !== undefined) data.description = sanitizeInput(body.description, 300) || null

  if (adding) {
    if (!['percent', 'fixed'].includes(body.discountType)) bad('Discount type must be percent or fixed')
    data.discountType = body.discountType
  }
  if (adding || body.discountValue !== undefined) {
    const n = blank(body.discountValue) ? NaN : Number(body.discountValue)
    const percent = (data.discountType || current?.discountType) === 'percent'
    if (!Number.isFinite(n) || n <= 0) bad('Discount must be more than 0')
    if (percent && n > 100) bad('Discount cannot be more than 100%')
    data.discountValue = n
  }
  if (body.maxDiscountAmount !== undefined) {
    data.maxDiscountAmount = blank(body.maxDiscountAmount) ? null : number(body.maxDiscountAmount, 'Maximum discount', { min: 1 })
  }
  if (body.minOrderAmount !== undefined) {
    data.minOrderAmount = blank(body.minOrderAmount) ? 0 : number(body.minOrderAmount, 'Minimum order')
  }
  if (body.totalUsageLimit !== undefined) {
    data.totalUsageLimit = blank(body.totalUsageLimit) ? null : number(body.totalUsageLimit, 'Total uses', { min: 1, whole: true })
  }
  if (body.perUserLimit !== undefined) {
    data.perUserLimit = blank(body.perUserLimit) ? 1 : number(body.perUserLimit, 'Uses per person', { min: 1, whole: true })
  }
  if (body.validFrom !== undefined) data.validFrom = blank(body.validFrom) ? null : day(body.validFrom, false, 'Start date')
  if (body.validUntil !== undefined) data.validUntil = blank(body.validUntil) ? null : day(body.validUntil, true, 'End date')

  const from = data.validFrom !== undefined ? data.validFrom : current?.validFrom
  const until = data.validUntil !== undefined ? data.validUntil : current?.validUntil
  if (from && until && new Date(from) > new Date(until)) bad('End date must be after the start date')

  if (body.applicableBookingTypes !== undefined) {
    data.applicableBookingTypes = (Array.isArray(body.applicableBookingTypes) ? body.applicableBookingTypes : [])
      .filter((t) => ['hospital', 'online', 'lab'].includes(t))
  }
  return data
}

/** Super admin, whoever created it, or the hospital / lab it belongs to. */
export async function canManageCoupon(user, coupon) {
  if (!user || !coupon) return false
  if (user.role === 'super_admin') return true
  if (!['hospital_admin', 'lab_admin'].includes(user.role)) return false
  if (coupon.createdBy?.userId === user.id) return true

  const isLab = user.role === 'lab_admin'
  const ids = isLab ? coupon.labIds : coupon.hospitalIds
  if (coupon.couponType !== (isLab ? 'lab' : 'hospital') || ids?.length !== 1) return false
  const own = await prisma[isLab ? 'lab' : 'hospital'].findFirst({ where: { adminUserId: user.id }, select: { id: true } })
  return own?.id === ids[0]
}
