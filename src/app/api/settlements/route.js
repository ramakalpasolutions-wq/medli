import { apiError } from '@/lib/utils/apiError'
import { prisma }     from '@/lib/prisma'
import { getRegionScope, entitiesInScope } from '@/lib/utils/regionScope'
import { initiateSettlement } from '@/lib/services/settlement.service'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole }  from '@/lib/middleware/rbac.middleware'
import {
  getPaginationParams,
  buildPaginationMeta,
} from '@/lib/utils/helpers'
import {
  successResponse,
  errorResponse,
  handleOptions,
  paginatedResponse,
} from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function GET(request) {
  return verifyAuth(request, async (req, user) => {
    try {
      checkRole(
        user,
        'super_admin', 'regional_manager',
        'hospital_admin', 'lab_admin',
      )

      const { searchParams } = new URL(request.url)
      const status     = searchParams.get('status')     || ''
      const entityType = searchParams.get('entityType') || ''
      const entityId   = searchParams.get('entityId')   || ''
      const from       = searchParams.get('from')       || ''
      const to         = searchParams.get('to')         || ''

      const { page, limit, skip, take } = getPaginationParams(
        searchParams.get('page'),
        searchParams.get('limit'),
      )

      const where = {}

      // ✅ Support status as array e.g. status=pending,processing
      if (status) {
        const statuses = status.split(',').map((s) => s.trim()).filter(Boolean)
        where.status = statuses.length === 1
          ? statuses[0]
          : { in: statuses }
      }

      if (entityType) where.entityType = entityType

      // ✅ Date range filter for table/history/export views
      if (from || to) {
        const createdAt = {}

        if (from) {
          const fromDate = new Date(`${from}T00:00:00.000+05:30`)
          if (Number.isNaN(fromDate.getTime())) {
            return errorResponse('Invalid from date', 400)
          }
          createdAt.gte = fromDate
        }

        if (to) {
          const toDate = new Date(`${to}T23:59:59.999+05:30`)
          if (Number.isNaN(toDate.getTime())) {
            return errorResponse('Invalid to date', 400)
          }
          createdAt.lte = toDate
        }

        if (createdAt.gte && createdAt.lte && createdAt.gte > createdAt.lte) {
          return errorResponse('From date cannot be greater than To date', 400)
        }

        where.createdAt = createdAt
      }

      // ── Role-based filtering ────────────────────────────────────────
      if (user.role === 'hospital_admin') {
        const hospital = await prisma.hospital.findFirst({
          where:  { adminUserId: user.userId },
          select: { id: true, name: true },
        })

        if (!hospital) return errorResponse('No hospital is linked to this account', 403)
        where.entityType = 'hospital'
        where.entityId   = hospital.id
      } else if (user.role === 'lab_admin') {
        const lab = await prisma.lab.findFirst({
          where:  { adminUserId: user.userId },
          select: { id: true, name: true },
        })

        if (!lab) return errorResponse('No lab is linked to this account', 403)
        where.entityType = 'lab'
        where.entityId   = lab.id
      } else if (entityId) {
        // super_admin / regional_manager — optional filter
        where.entityId = entityId
      }

      const scope = await getRegionScope(user)
      if (scope) where.AND = [entitiesInScope(scope)]

      const [settlements, total] = await Promise.all([
        prisma.settlement.findMany({
          where,
          skip,
          take,
          orderBy: { createdAt: 'desc' },
        }),
        prisma.settlement.count({ where }),
      ])

      return paginatedResponse(
        settlements,
        buildPaginationMeta(total, page, limit),
        'settlements',
      )

    } catch (error) {

      console.error('[GET /api/settlements]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}

export async function POST(request) {
  return verifyAuth(request, async (req, user) => {
    try {
      checkRole(user, 'super_admin')

      const body = await request.json()

      if (!body.entityType) return errorResponse('entityType is required', 400)
      if (!body.entityId)   return errorResponse('entityId is required', 400)

      // Amounts and bookings are always worked out here, never taken from
      // the request, so a settlement can't be created for money not owed.
      const { settlement } = await initiateSettlement({
        entityType:  body.entityType,
        entityId:    body.entityId,
        periodFrom:  body.periodFrom,
        periodTo:    body.periodTo,
        initiatedBy: user.userId,
        notes:       body.notes,
      })

      return successResponse(settlement, 'Settlement created', 201)

    } catch (error) {

      console.error('[POST /api/settlements]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}