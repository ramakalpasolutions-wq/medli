// src/lib/utils/testInput.js
//
// One set of rules for adding and editing a lab test, used by /api/tests
// and /api/labs/[id]/tests.

import { prisma } from '@/lib/prisma'
import { sanitizeInput } from './validators'
import { HttpError } from './httpError'

const MAX_PRICE = 1000000
const REMOVED = /-REMOVED-[A-Z0-9]+$/

const rand = () => Math.random().toString(36).slice(2, 8).toUpperCase()
const blank = (v) => v === undefined || v === null || v === ''
const text = (v, max = 500) => sanitizeInput(v, max) || null
const bad = (message) => { throw new HttpError(400, message, 'VALIDATION_ERROR') }

function price(value, label) {
  const n = Number(value)
  if (blank(value) || !Number.isFinite(n) || n <= 0 || n > MAX_PRICE) bad(`${label} must be more than ₹0`)
  return n
}

/** `current` = the saved test when editing; leave out when adding. */
export function readTestInput(body, current = null) {
  const data = {}
  const adding = !current

  if (adding || body.name !== undefined) {
    data.name = sanitizeInput(body.name, 150)
    if (!data.name) bad('Test name is required')
  }
  if (adding || body.price !== undefined) data.price = price(body.price, 'Price')
  if (body.discountedPrice !== undefined) {
    data.discountedPrice = blank(body.discountedPrice) ? null : price(body.discountedPrice, 'Offer price')
  }
  const full  = data.price ?? current?.price
  const offer = data.discountedPrice !== undefined ? data.discountedPrice : current?.discountedPrice
  if (offer != null && offer > full) bad('Offer price must not be more than the price')

  if (body.category !== undefined) data.category = text(body.category, 80)
  if (body.sampleType !== undefined) data.sampleType = text(body.sampleType, 80)
  if (body.preparationInstructions !== undefined) data.preparationInstructions = text(body.preparationInstructions, 1000)
  if (body.parameters !== undefined) {
    data.parameters = (Array.isArray(body.parameters) ? body.parameters : []).map((p) => text(p, 100)).filter(Boolean)
  }
  if (body.turnaroundTime !== undefined) {
    if (blank(body.turnaroundTime) || blank(body.turnaroundTime.value)) data.turnaroundTime = null
    else {
      const value = Number(body.turnaroundTime.value)
      if (!Number.isInteger(value) || value <= 0) bad('Report time must be a whole number')
      data.turnaroundTime = { value, unit: body.turnaroundTime.unit === 'days' ? 'days' : 'hours' }
    }
  }
  if (adding || body.code !== undefined) {
    data.code = (text(body.code, 40) || `CUST-${rand()}`).toUpperCase()
  }
  if (body.isActive !== undefined) data.isActive = Boolean(body.isActive)
  return data
}

/**
 * A code is unique inside a lab. An offered test keeps its code; a removed
 * one gives it up, so the lab can use it again. The removed test itself
 * stays, because old bookings still point at it.
 */
export async function claimTestCode(labId, code, ownId = null) {
  if (!code) return
  const holder = await prisma.test.findFirst({
    where:  { labId, code, ...(ownId && { NOT: { id: ownId } }) },
    select: { id: true, name: true, isActive: true },
  })
  if (!holder) return
  if (holder.isActive) {
    throw new HttpError(409, `Code ${code} is already used by "${holder.name}"`, 'DUPLICATE')
  }
  await prisma.test.update({ where: { id: holder.id }, data: { code: `${code}-REMOVED-${rand()}` } })
}

export async function createLabTest(labId, body) {
  const data = readTestInput(body)
  await claimTestCode(labId, data.code)
  return prisma.test.create({ data: { ...data, labId, isActive: true, isCustom: true } })
}

export async function updateLabTest(test, body) {
  const data = readTestInput(body, test)

  // Offering a removed test again: give it its old code back when free.
  if (data.isActive && !test.isActive && data.code === undefined && REMOVED.test(test.code || '')) {
    const original = test.code.replace(REMOVED, '')
    const taken = await prisma.test.findFirst({ where: { labId: test.labId, code: original }, select: { id: true } })
    if (!taken) data.code = original
  }
  if (data.code && data.code !== test.code) await claimTestCode(test.labId, data.code, test.id)
  return prisma.test.update({ where: { id: test.id }, data })
}

/** Add every active default test the lab doesn't have yet, switched off. */
export async function syncTemplatesToLab(labId, templates) {
  const existing = await prisma.test.findMany({ where: { labId }, select: { code: true, templateId: true } })
  const codes = new Set(existing.map((t) => t.code))
  const ids = new Set(existing.map((t) => t.templateId).filter(Boolean))
  const missing = templates.filter((t) => !codes.has(t.code) && !ids.has(t.id))
  if (missing.length) {
    await prisma.test.createMany({
      data: missing.map((t) => ({
        labId,
        templateId:              t.id,
        name:                    t.name,
        code:                    t.code,
        category:                t.category,
        parameters:              t.parameters,
        price:                   t.suggestedPrice,
        turnaroundTime:          t.turnaroundTime,
        sampleType:              t.sampleType,
        preparationInstructions: t.preparationInstructions,
        isActive:                false, // the lab decides
        isCustom:                false,
      })),
    })
  }
  return missing.length
}
