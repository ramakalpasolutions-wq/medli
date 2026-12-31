import { apiError } from '@/lib/utils/apiError'
import { NextResponse } from 'next/server'
import { resolveLocation } from '@/lib/utils/geocode'
import { guardSuperAdmin, guardLabManager } from '@/lib/middleware/guards'
import { prisma } from '@/lib/prisma'
import { generateUniqueSlug } from '@/lib/utils/slugify'
import * as XLSX from 'xlsx'

export async function POST(request) {
  const guard = await guardSuperAdmin(request)
  if (guard.response) return guard.response

  try {
    const formData = await request.formData()
    const file = formData.get('file')

    if (!file) {
      return NextResponse.json({ success: false, error: 'No file uploaded' }, { status: 400 })
    }

    const buffer = await file.arrayBuffer()
    const workbook = XLSX.read(new Uint8Array(buffer), { type: 'array' })
    const sheetName = workbook.SheetNames[0]
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName])

    console.log(`🏥 Parsing ${rows.length} hospital bulk entries...`)

    const results = { created: 0, failed: 0, errors: [] }

    let geocodeLookups = 0
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      const name = String(row['Name'] || '').trim()
      const contactPhone = String(row['Contact Phone'] || '').trim()
      const contactEmail = String(row['Contact Email'] || '').trim().toLowerCase()
      const line1 = String(row['Address Line 1'] || '').trim()
      const city = String(row['City'] || '').trim()
      const state = String(row['State'] || '').trim()
      const pinCode = String(row['Pincode'] || row['Pin Code'] || '').trim()
      
      const lat = parseFloat(row['Latitude'])
      const lng = parseFloat(row['Longitude'])

      const deptsRaw = row['Departments'] || ''
      const servicesRaw = row['Services'] || ''
      const fee = parseFloat(row['Platform Fee %'] || 10)

      if (!name) {
        results.failed++
        results.errors.push(`Row ${i + 2}: Hospital Name is missing.`)
        continue;
      }

      try {
        const slug = await generateUniqueSlug(name, 'hospital')

        // Sheet coordinates, or looked up from the address (Nominatim allows
        // ~1 request/second, so pause after each lookup).
        // Capped at 20 lookups per upload to stay inside the 30s API limit;
        // run scripts/geocode-places.mjs for the rest.
        const sheetHasCoords = !isNaN(lat) && !isNaN(lng)
        let location
        if (sheetHasCoords) {
          location = { type: 'Point', coordinates: [lng, lat] }
        } else if (geocodeLookups < 20) {
          geocodeLookups++
          location = await resolveLocation({ address: { line1, city, state, pinCode } })
          await new Promise((r) => setTimeout(r, 1100))
        }

        await prisma.hospital.create({
          data: {
            name,
            slug,
            contactPhone: contactPhone || null,
            contactEmail: contactEmail || null,
            address: {
              line1,
              city,
              state,
              pinCode,
            },
            location,
            departments: deptsRaw ? deptsRaw.split(',').map(d => d.trim()).filter(Boolean) : [],
            services: servicesRaw ? servicesRaw.split(',').map(s => s.trim()).filter(Boolean) : [],
            platformFeePercent: fee,
            isApproved: true, // Bulk uploads by admin are auto-approved
            isActive: true,
            images: {
              cover: null,
              logo: null,
              gallery: [],
            },
            rating: {
              average: 0,
              count: 0
            }
          }
        })
        results.created++
      } catch (err) {
        console.error(`❌ Error inserting row ${i + 2}:`, err.message)
        results.failed++
        results.errors.push(`Row ${i + 2} (${name}): ${err.message}`)
      }
    }

    return NextResponse.json({
      success: true,
      data: results
    })

  } catch (err) {
    console.error('[Bulk Upload Hospitals Exception]', err)
    return apiError(err, 'Something went wrong. Please try again.')
  }
}