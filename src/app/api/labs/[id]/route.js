export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

import { canSeePlacePrivate, publicPlace } from '@/lib/utils/publicFields'
import { placeInputError } from '@/lib/utils/placeInput'
import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { cache } from '@/lib/cache'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import { sanitizeInput } from '@/lib/utils/validators'
import { resolveLocation } from '@/lib/utils/geocode'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

export async function GET(request, { params }) {
  try {
    const { id } = await params

    const cacheKey = `lab:${id}`
    const cached   = await cache.get(cacheKey)
    let lab = typeof cached === 'string' ? JSON.parse(cached) : cached

    if (!lab) {
      lab = await prisma.lab.findUnique({ where: { id } })
      if (!lab) return errorResponse('Lab not found', 'NOT_FOUND', 404)
      await cache.set(cacheKey, JSON.stringify(lab), 300)
    }

    const canSee = await canSeePlacePrivate(await verifyAuth(request), 'lab', lab)
    return successResponse(canSee ? lab : publicPlace(lab))
  } catch (err) {
    console.error('[Lab GET]', err.message)
    return apiError(err, 'Failed to fetch lab')
  }
}

async function updateLab(request, { params }) {
  try {
    const { id } = await params
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)

    const authUserId = user.userId || user.id

    const lab = await prisma.lab.findUnique({ where: { id } })
    if (!lab) {
      return errorResponse('Lab not found', 'NOT_FOUND', 404)
    }

    if (user.role === 'lab_admin') {
      if (lab.adminUserId !== authUserId) {
        return errorResponse('Access denied', 'FORBIDDEN', 403)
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
        line1: body.address?.line1 || null,
        city: body.address?.city || null,
        state: body.address?.state || null,
        pinCode: body.address?.pinCode || null,
      }
    }

    if (body.location !== undefined) {
      if (
        body.location?.lat !== undefined &&
        body.location?.lng !== undefined
      ) {
        updateData.location = {
          type: 'Point',
          coordinates: [
            parseFloat(body.location.lng),
            parseFloat(body.location.lat),
          ],
        }
      } else if (
        body.location?.type === 'Point' &&
        Array.isArray(body.location.coordinates) &&
        body.location.coordinates.length === 2
      ) {
        updateData.location = {
          type: 'Point',
          coordinates: [
            parseFloat(body.location.coordinates[0]),
            parseFloat(body.location.coordinates[1]),
          ],
        }
      } else if (body.location === null) {
        updateData.location = null
      }
    }

    if (body.images !== undefined) {
      updateData.images = body.images
    }

    if (body.certifications !== undefined) {
      updateData.certifications = Array.isArray(body.certifications)
        ? body.certifications
        : []
    }

    if (body.homeCollection !== undefined) {
      updateData.homeCollection = body.homeCollection
    }

    if (body.walkInSlots !== undefined) {
      updateData.walkInSlots = Array.isArray(body.walkInSlots)
        ? body.walkInSlots
        : []
    }

    if (body.contactPhone !== undefined) {
      updateData.contactPhone = sanitizeInput(body.contactPhone) || null
    }

    if (body.contactEmail !== undefined) {
      updateData.contactEmail = sanitizeInput(body.contactEmail).toLowerCase() || null
    }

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

    const updated = await prisma.lab.update({
      where: { id },
      data: updateData,
    })

    await cache.del(`lab:${id}`)

    try {
      await cache.del('labs:list')
    } catch {}

    if (body.location !== undefined) {
      try {
        await cache.delPattern('nearby:labs:*')
      } catch {}
    }

    return successResponse(updated, 'Lab updated')
  } catch (err) {
    console.error('[Lab Update]', err.message)


    return apiError(err, 'Failed to update lab')
  }
}

export async function PUT(request, context) {
  return updateLab(request, context)
}

export async function PATCH(request, context) {
  return updateLab(request, context)
}