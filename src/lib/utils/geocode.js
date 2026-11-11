// src/lib/utils/geocode.js
//
// Address → coordinates, so hospitals and labs show up in "nearby" search
// even when admins don't type latitude/longitude. Uses OpenStreetMap
// Nominatim, same as /api/location/search (max ~1 request/second).

const NOMINATIM = 'https://nominatim.openstreetmap.org/search'
const USER_AGENT = 'MEDLI-Healthcare/1.0 (https://www.medli.in)'

const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim()

// "Narasaraopet, Andhra Pradesh" → "narasaraopet"
export function cityKey(value) {
  return clean(value).split(',')[0].toLowerCase()
}

export function hasCoordinates(location) {
  const c = location?.coordinates
  return (
    Array.isArray(c) &&
    c.length >= 2 &&
    Number.isFinite(Number(c[0])) &&
    Number.isFinite(Number(c[1])) &&
    !(Number(c[0]) === 0 && Number(c[1]) === 0)
  )
}

// Small in-memory cache: many places share a PIN code or town.
const recent = new Map()
function remember(q, hit) {
  if (recent.size > 500) recent.delete(recent.keys().next().value)
  recent.set(q, hit)
}

async function search(q) {
  const url = new URL(NOMINATIM)
  url.searchParams.set('q', q)
  url.searchParams.set('format', 'json')
  url.searchParams.set('limit', '1')
  url.searchParams.set('countrycodes', 'in')

  const get = () =>
    fetch(url, {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' },
      signal: AbortSignal.timeout(8000),
    })
  let res = await get()
  if (res.status === 429 || res.status === 503) {
    // Throttled: wait and try once more.
    await new Promise((r) => setTimeout(r, 3000))
    res = await get()
  }
  // Throw (not return null) so a throttled/failed call isn't cached as "no match".
  if (!res.ok) throw new Error(`geocoder HTTP ${res.status}`)
  const [hit] = await res.json()
  if (!hit) return null
  const lat = Number(hit.lat)
  const lng = Number(hit.lon)
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng, matched: q } : null
}

/**
 * Best-effort geocode of an Address ({ line1, city, state, pinCode }).
 * Tries the most precise query first, then falls back to pincode/city.
 * Returns { type: 'Point', coordinates: [lng, lat], matched } or null.
 */
export async function geocodeAddress(address) {
  if (!address) return null
  const city = clean(address.city).split(',')[0]
  const state = clean(address.state)
  const pin = clean(address.pinCode)
  const line1 = clean(address.line1)

  const queries = [
    [line1, city, state, pin].filter(Boolean).join(', '),
    pin && `${pin}, India`,
    city && [city, state, 'India'].filter(Boolean).join(', '),
  ].filter(Boolean)

  let first = true
  for (const q of [...new Set(queries)]) {
    try {
      let hit = recent.get(q)
      if (hit === undefined) {
        // Nominatim allows ~1 request/second.
        if (!first) await new Promise((r) => setTimeout(r, 1100))
        first = false
        hit = await search(q)
        remember(q, hit)
      }
      if (hit) return { type: 'Point', coordinates: [hit.lng, hit.lat], matched: hit.matched }
    } catch {
      // try the next, less precise query
    }
  }
  return null
}

/**
 * For create/update routes: the location to save, given what the admin
 * sent. Keeps provided coordinates; otherwise geocodes the address.
 * Never throws. Returns undefined when there is nothing to save.
 */
export async function resolveLocation({ location, address }) {
  if (location && hasCoordinates(location)) {
    return { type: 'Point', coordinates: [Number(location.coordinates[0]), Number(location.coordinates[1])] }
  }
  if (location && Number.isFinite(Number(location.lat)) && Number.isFinite(Number(location.lng)) && location.lat !== '' && location.lng !== '') {
    return { type: 'Point', coordinates: [Number(location.lng), Number(location.lat)] }
  }
  try {
    const geo = await geocodeAddress(address)
    return geo ? { type: 'Point', coordinates: geo.coordinates } : undefined
  } catch {
    return undefined
  }
}
