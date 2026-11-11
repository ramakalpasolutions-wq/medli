#!/usr/bin/env node
// Fill in missing map coordinates for hospitals and labs from their address,
// so they show up in "nearby" search. Also creates the 2dsphere geo indexes.
//
//   node scripts/geocode-places.mjs            # preview only, writes nothing
//   node scripts/geocode-places.mjs --apply    # save coordinates + indexes
//   npm run test:env -- node scripts/geocode-places.mjs --apply   # test DB
//
// Uses OpenStreetMap Nominatim (1 request/second). Places that already
// have coordinates are left alone.

import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { geocodeAddress, hasCoordinates } from '../src/lib/utils/geocode.js'

const apply = process.argv.includes('--apply')
const prisma = new PrismaClient()
const db = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/.exec(process.env.DATABASE_URL || '')?.[1] || '?'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

console.log(`${apply ? 'APPLYING to' : 'Preview of'} database "${db}"\n`)

let found = 0
let missing = 0

for (const model of ['hospital', 'lab']) {
  const rows = await prisma[model].findMany({
    select: { id: true, name: true, address: true, location: true },
    orderBy: { createdAt: 'asc' },
  })
  for (const row of rows) {
    if (hasCoordinates(row.location)) continue
    const geo = await geocodeAddress(row.address)
    await sleep(1100)
    if (!geo) {
      missing++
      console.log(`  NOT FOUND  ${model.padEnd(8)} ${row.name}  (${[row.address?.city, row.address?.pinCode].filter(Boolean).join(', ') || 'no address'})`)
      continue
    }
    found++
    const [lng, lat] = geo.coordinates
    console.log(`  ${apply ? 'SAVED    ' : 'would set'}  ${model.padEnd(8)} ${row.name}  → ${lat.toFixed(5)}, ${lng.toFixed(5)}  (matched "${geo.matched}")`)
    if (apply) {
      await prisma[model].update({
        where: { id: row.id },
        data: { location: { type: 'Point', coordinates: [lng, lat] } },
      })
    }
  }
}

if (apply) {
  for (const collection of ['hospitals', 'labs']) {
    try {
      await prisma.$runCommandRaw({
        createIndexes: collection,
        indexes: [{ key: { location: '2dsphere' }, name: 'location_2dsphere' }],
      })
      console.log(`  index      ${collection}.location (2dsphere) ok`)
    } catch (e) {
      console.log(`  index      ${collection}: ${e.message}`)
    }
  }
}

console.log(`\n${found} located, ${missing} not found.${apply ? '' : ' Nothing was written — re-run with --apply to save.'}`)
await prisma.$disconnect()
