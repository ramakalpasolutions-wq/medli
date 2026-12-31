export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

import { canSeePlacePrivate, publicPlace } from '@/lib/utils/publicFields'
import { placeInputError } from '@/lib/utils/placeInput'
import { apiError } from '@/lib/utils/apiError'
import { prisma }        from '@/lib/prisma'
import { cache }         from '@/lib/cache'
import { verifyAuth }    from '@/lib/middleware/auth.middleware'
import { checkRole }     from '@/lib/middleware/rbac.middleware'
import { sanitizeInput } from '@/lib/utils/validators'
import { resolveLocation } from '@/lib/utils/geocode'
import {
  successResponse,
  errorResponse,
  handleOptions,
} from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function GET(request, { params }) {
  try {
    // ✅ await params
    const { id } = await params

    const cacheKey = `hospital:${id}`
    const cached   = await cache.get(cacheKey)
    let hospital = typeof cached === 'string' ? JSON.parse(cached) : cached

    if (!hospital) {
      hospital = await prisma.hospital.findUnique({ where: { id } })
      if (!hospital) return errorResponse('Hospital not found', 'NOT_FOUND', 404)
      await cache.set(cacheKey, JSON.stringify(hospital), 300)
    }

    const canSee = await canSeePlacePrivate(await verifyAuth(request), 'hospital', hospital)
    return successResponse(canSee ? hospital : publicPlace(hospital))
  } catch (error) {
    console.error('[GET /api/hospitals/[id]]', error)
    return apiError(error, 'Failed to fetch hospital')
  }
}

export async function PUT(request, { params }) {
  return verifyAuth(request, async (req, user) => {
    try {
      // ✅ await params
      const { id } = await params

      const hospital = await prisma.hospital.findUnique({ where: { id } })
      if (!hospital) {
        return errorResponse('Hospital not found', 404)
      }

      // Access control
      if (user.role === 'hospital_admin') {
        // ✅ use user.userId not user.id
        if (hospital.adminUserId !== user.userId) {
          return errorResponse('Access denied', 403)
        }
      } else {
        checkRole(user, 'super_admin')
      }

      const body = await request.json()
      const invalid = placeInputError(body)
      if (invalid) return errorResponse(invalid, 'VALIDATION_ERROR', 400)
      const updateData = {}

      if (body.name !== undefined) {
        updateData.name = sanitizeInput(body.name)
      }

      if (body.slug !== undefined && user.role === 'super_admin') {
        updateData.slug = sanitizeInput(body.slug)
      }

      if (body.address !== undefined) {
        updateData.address = {
          line1:   body.address?.line1   || null,
          city:    body.address?.city    || null,
          state:   body.address?.state   || null,
          pinCode: body.address?.pinCode || null,
        }
      }

      if (body.location !== undefined) {
        if (body.location?.lat !== undefined && body.location?.lng !== undefined) {
          updateData.location = {
            type:        'Point',
            coordinates: [
              parseFloat(body.location?.lng),
              parseFloat(body.location?.lat),
            ],
          }
        } else if (
          body.location?.type === 'Point' &&
          Array.isArray(body.location?.coordinates) &&
          body.location?.coordinates.length === 2
        ) {
          updateData.location = {
            type:        'Point',
            coordinates: [
              parseFloat(body.location?.coordinates[0]),
              parseFloat(body.location?.coordinates[1]),
            ],
          }
        }
      }

      if (body.departments !== undefined) {
        updateData.departments = Array.isArray(body.departments) ? body.departments : []
      }

      if (body.services !== undefined) {
        updateData.services = Array.isArray(body.services) ? body.services : []
      }

      if (body.images        !== undefined) updateData.images        = body.images
      if (body.contactPhone  !== undefined) updateData.contactPhone  = sanitizeInput(body.contactPhone) || null
      if (body.contactEmail  !== undefined) updateData.contactEmail  = sanitizeInput(body.contactEmail).toLowerCase() || null
      if (body.operatingHours !== undefined) updateData.operatingHours = body.operatingHours

      if (![undefined, null, ''].includes(body.platformFeePercent) && user.role === 'super_admin') {
        updateData.platformFeePercent = Number(body.platformFeePercent)
      }

      if (body.regionId !== undefined && user.role === 'super_admin') {
        updateData.regionId = body.regionId || null
      }

      // Address given but no coordinates → look them up, so this place
      // appears in "nearby" search.
      if (updateData.address && !updateData.location) {
        const located = await resolveLocation({ address: updateData.address })
        if (located) updateData.location = located
      }

      const updated = await prisma.hospital.update({
        where: { id },
        data:  updateData,
      })

      await cache.del(`hospital:${id}`)

      if (body.location !== undefined) {
        cache.flush('nearby:hospitals:*').catch(() => null)
      }

      return successResponse(updated, 'Hospital updated')

    } catch (error) {
      console.error('[PUT /api/hospitals/[id]]', error)
      return apiError(error, 'Failed to update hospital')
    }
  })
}

export async function DELETE(request, { params }) {
  return verifyAuth(request, async (req, user) => {
    try {
      checkRole(user, 'super_admin')

      const { id } = await params

      const hospital = await prisma.hospital.findUnique({ where: { id } })
      if (!hospital) {
        return errorResponse('Hospital not found', 404)
      }

      // Soft delete — just deactivate
      await prisma.hospital.update({
        where: { id },
        data:  { isActive: false, isApproved: false },
      })

      await cache.del(`hospital:${id}`)

      return successResponse({ id }, 'Hospital deactivated')

    } catch (error) {
      console.error('[DELETE /api/hospitals/[id]]', error)
      return apiError(error, 'Failed to delete hospital')
    }
  })
}