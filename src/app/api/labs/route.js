// C:\Users\ASUS\medli2\src\app\api\labs\route.js
// ✅ FIXED: Public listing always filters inactive labs.
//           Only super_admin / regional_manager can see inactive ones.

import { apiError } from '@/lib/utils/apiError'
import { prisma }     from '@/lib/prisma'
import { resolveLocation } from '@/lib/utils/geocode'
import { getRegionScope } from '@/lib/utils/regionScope'
import { publicPlace } from '@/lib/utils/publicFields'
import { placeInputError, feeOrDefault } from '@/lib/utils/placeInput'
import { getSetting } from '@/lib/utils/platformSettings'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole }  from '@/lib/middleware/rbac.middleware'
import {
  getPaginationParams,
  slugify,
  buildPaginationMeta,
  escapeSearch,
} from '@/lib/utils/helpers'
import {
  sanitizeInput,
  sanitizeName,
} from '@/lib/utils/validators'
import {
  successResponse,
  errorResponse,
  handleOptions,
  paginatedResponse,
} from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

/* ────────────────────────────────────────────────────────────
   GET
──────────────────────────────────────────────────────────── */
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url)
    const search     = sanitizeInput(searchParams.get('search') || '')
    const city       = sanitizeInput(searchParams.get('city')   || '')
    const state      = sanitizeInput(searchParams.get('state')  || '')
    const isApproved = searchParams.get('isApproved')
    const isActive   = searchParams.get('isActive')
    const adminOnly  = searchParams.get('adminOnly') === 'true'

    const { page, limit, skip, take } = getPaginationParams(
      searchParams.get('page'),
      searchParams.get('limit'),
    )

    // ── adminOnly: lab_admin fetching their own lab ───────────────────────────
    if (adminOnly) {
      return verifyAuth(request, async (req, user) => {
        const lab = await prisma.lab.findFirst({
          where: { adminUserId: user.userId },
        })
        return successResponse({
          labs:       lab ? [lab] : [],
          pagination: { page: 1, limit: 1, total: lab ? 1 : 0, totalPages: 1 },
        })
      })
    }

    // ── Determine caller role ────────────────────────────────────────────────
    const caller = await verifyAuth(request) // null for visitors
    const callerRole = caller?.role || null
    const scope = await getRegionScope(caller)

    const isSuperOrRegional =
      callerRole === 'super_admin' || callerRole === 'regional_manager'

    // ── Build where ──────────────────────────────────────────────────────────
    const where = {}

    if (search) {
      where.OR = [
        { name: { contains: escapeSearch(search), mode: 'insensitive' } },
        { slug: { contains: escapeSearch(search), mode: 'insensitive' } },
      ]
    }

    const addressFilter = {}
    if (city)  addressFilter.city  = { equals: city,  mode: 'insensitive' }
    if (state) addressFilter.state = { equals: state, mode: 'insensitive' }
    if (Object.keys(addressFilter).length > 0) {
      where.address = { is: addressFilter }
    }

    if (isSuperOrRegional) {
      // Admins may pass explicit filters
      if (isApproved !== null && isApproved !== '' && isApproved !== undefined) {
        where.isApproved = isApproved === 'true'
      }
      if (isActive !== null && isActive !== '' && isActive !== undefined) {
        where.isActive = isActive === 'true'
      }
      if (scope) where.regionId = { in: scope.regionIds }
    } else {
      // ✅ Everyone else always sees only active + approved labs
      where.isApproved = true
      where.isActive   = true
    }

    const [labs, total] = await Promise.all([
      prisma.lab.findMany({
        where, skip, take,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, name: true, slug: true,
          address: true, location: true,
          images: true,
          certifications: true, homeCollection: true, walkInSlots: true,
          contactPhone: true, contactEmail: true,
          rating: true,
          isApproved: true, isActive: true,
          platformFeePercent: true,
          adminUserId: true, regionId: true,
          createdAt: true, updatedAt: true,
        },
      }),
      prisma.lab.count({ where }),
    ])

    return paginatedResponse(
      isSuperOrRegional ? labs : labs.map(publicPlace),
      buildPaginationMeta(total, page, limit),
      'labs',
    )

  } catch (error) {
    console.error('[GET /api/labs]', error)
    return apiError(error, 'Something went wrong. Please try again.')
  }
}

/* ────────────────────────────────────────────────────────────
   POST
──────────────────────────────────────────────────────────── */
export async function POST(request) {
  return verifyAuth(request, async (req, user) => {
    try {
      checkRole(user, 'super_admin', 'regional_manager')

      const body    = await request.json()
      const invalid = placeInputError(body, { nameRequired: true })
      if (invalid) return errorResponse(invalid, 'VALIDATION_ERROR', 400)

      // A regional manager adds places to a region of their own.
      const scope = await getRegionScope(user)
      const regionId = body.regionId || scope?.regionIds[0] || undefined
      if (scope && !scope.regionIds.includes(regionId)) {
        return errorResponse(
          scope.regionIds.length ? 'You can add places to your own region only' : 'No region is assigned to you yet',
          'FORBIDDEN',
          403
        )
      }

      const name = sanitizeName(body.name)
      if (!name) return errorResponse('Invalid lab name', 400)

      let slug     = slugify(name)
      const exists = await prisma.lab.findUnique({ where: { slug } })
      if (exists)  slug = `${slug}-${Date.now()}`

      const certifications = Array.isArray(body.certifications) && body.certifications.length > 0
        ? body.certifications : ['Diagnostic Services']

      const defaultHomeCollection = { enabled: false, areaCoverage: [], slots: [] }
      const defaultImages         = { cover: null, logo: null, gallery: [] }

      const lab = await prisma.lab.create({
        data: {
          name,
          slug,
          address:            body.address  || undefined,
          // Admin-entered coordinates, or looked up from the address.
          location:           await resolveLocation({ location: body.location, address: body.address }),
          images:             body.images   || defaultImages,
          certifications,
          homeCollection:     body.homeCollection || defaultHomeCollection,
          walkInSlots:        Array.isArray(body.walkInSlots) ? body.walkInSlots : [],
          contactPhone:       sanitizeInput(body.contactPhone || ''),
          contactEmail:       sanitizeInput(body.contactEmail || '').toLowerCase(),
          adminUserId:        body.adminUserId || undefined,
          regionId,
          platformFeePercent: feeOrDefault(
            body.platformFeePercent,
            (await getSetting('platform_fee_defaults')).lab
          ),
          rating:     { average: 0, count: 0 },
          isApproved: user.role === 'super_admin',
          isActive:   true,
        },
      })

      return successResponse(lab, 'Lab created successfully', 201)

    } catch (error) {
      console.error('[POST /api/labs]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}