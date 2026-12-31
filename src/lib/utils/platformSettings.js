// src/lib/utils/platformSettings.js
//
// The numbers on Super Admin → Settings. Everything that charges, refunds
// or reschedules reads them here, so a change there takes effect.

import { prisma } from '../prisma.js'

export const SETTING_DEFAULTS = {
  platform_fee_defaults: { hospital: 10, lab: 8 },
  cancellation_policy:   { above24h: 100, '12to24h': 50, '4to12h': 25, below4h: 0 },
  slot_rules:            { defaultSlotDuration: 10, maxReschedules: 2 },
  gst_config:            { gstin: '', gstRate: 18, hsnConsultation: '', hsnLab: '' },
  branding:              { platformName: 'MEDLI', supportEmail: '', supportPhone: '' },
}

const PERCENT_KEYS = {
  platform_fee_defaults: ['hospital', 'lab', 'online'],
  cancellation_policy:   ['above24h', '12to24h', '4to12h', 'below4h'],
  gst_config:            ['gstRate'],
}

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)

/** Saved values over the defaults. Unusable numbers fall back to the default. */
export function mergeSetting(key, saved) {
  const defaults = SETTING_DEFAULTS[key] || {}
  const out = { ...defaults, ...(isObject(saved) ? saved : {}) }
  for (const [name, def] of Object.entries(defaults)) {
    if (typeof def !== 'number') continue
    const n = out[name] === '' || out[name] === null ? NaN : Number(out[name])
    const max = PERCENT_KEYS[key]?.includes(name) ? 100 : Infinity
    out[name] = Number.isFinite(n) && n >= 0 && n <= max ? n : def
  }
  return out
}

export async function getSetting(key) {
  const row = await prisma.platformSetting.findUnique({
    where:  { key },
    select: { value: true },
  })
  return mergeSetting(key, row?.value)
}

/** Error text for values that must not be saved, or null. */
export function validateSetting(key, value) {
  if (!SETTING_DEFAULTS[key]) return null
  if (!isObject(value)) return 'Setting value must be an object'

  for (const name of PERCENT_KEYS[key] || []) {
    if (value[name] === undefined) continue
    const n = value[name] === '' || value[name] === null ? NaN : Number(value[name])
    if (!Number.isFinite(n) || n < 0 || n > 100) return `${name} must be between 0 and 100`
  }
  if (key === 'slot_rules') {
    if (value.defaultSlotDuration !== undefined) {
      const n = Number(value.defaultSlotDuration)
      if (!Number.isInteger(n) || n < 5 || n > 240) return 'Slot length must be 5 to 240 minutes'
    }
    if (value.maxReschedules !== undefined) {
      const n = Number(value.maxReschedules)
      if (value.maxReschedules === '' || !Number.isInteger(n) || n < 0 || n > 20) return 'Reschedules must be 0 to 20'
    }
  }
  return null
}

/** Settings anyone signed in may read (support contacts, refund rules). */
export const PUBLIC_SETTING_KEYS = [
  'branding', 'cancellation_policy', 'slot_rules', 'platform_fee_defaults', 'feature_flags', 'app_version',
]
