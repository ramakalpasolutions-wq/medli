// src/lib/utils/publicFields.js
//
// Hospital, lab and doctor pages are public. Account ids, the bank link and
// MEDLI's fee are not: only the people who manage the record see those.

import { getRegionScope, isInScope } from './regionScope.js'

const omit = (row, keys) => {
  if (!row) return row
  const out = { ...row }
  for (const k of keys) delete out[k]
  return out
}

export const publicPlace  = (place)  => omit(place, ['adminUserId', 'bankAccountId', 'platformFeePercent', 'regionId'])
export const publicDoctor = (doctor) => omit(doctor, ['userId'])

/** kind: 'hospital' | 'lab' */
export async function canSeePlacePrivate(user, kind, place) {
  if (!user || !place) return false
  if (user.role === 'super_admin') return true
  if (user.role === `${kind}_admin`) return place.adminUserId === (user.userId || user.id)
  if (user.role === 'regional_manager') {
    return isInScope(await getRegionScope(user), { entityType: kind, entityId: place.id })
  }
  return false
}
