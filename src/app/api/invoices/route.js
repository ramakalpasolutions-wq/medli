import { apiError } from '@/lib/utils/apiError'
import { prisma }     from '@/lib/prisma'
import { getRegionScope, entitiesInScope } from '@/lib/utils/regionScope'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import {
  getPaginationParams,
  buildPaginationMeta,
  generateInvoiceNumber,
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
      const { searchParams } = new URL(request.url)
      const type = searchParams.get('type') || ''

      const { page, limit, skip, take } = getPaginationParams(
        searchParams.get('page'),
        searchParams.get('limit'),
      )

      const where = {}

      // Role-based access
      if (user.role === 'user') {
        where.userId = user.userId
      } else if (user.role === 'hospital_admin') {
        const hospital = await prisma.hospital.findFirst({
          where:  { adminUserId: user.userId },
          select: { id: true },
        })
        if (!hospital) return errorResponse('No hospital is linked to this account', 403)
        where.entityType = 'hospital'
        where.entityId   = hospital.id
      } else if (user.role === 'lab_admin') {
        const lab = await prisma.lab.findFirst({
          where:  { adminUserId: user.userId },
          select: { id: true },
        })
        if (!lab) return errorResponse('No lab is linked to this account', 403)
        where.entityType = 'lab'
        where.entityId   = lab.id
      } else if (user.role === 'regional_manager') {
        Object.assign(where, entitiesInScope(await getRegionScope(user)))
      } else if (user.role !== 'super_admin') {
        // Doctors and anyone else: only invoices made out to them.
        where.userId = user.userId
      }

      if (type) where.type = type

      // Until January 2027 an invoice was made before the payment. Leave out
      // the ones whose payment never came; new ones are only made once paid.
      const neverPaid = await prisma.booking.findMany({
        where: {
          createdAt:     { lt: new Date('2027-01-15T00:00:00Z') },
          paymentStatus: { in: ['pending', 'failed'] },
          ...(where.userId ? { userId: where.userId } : {}),
        },
        select: { id: true },
      })
      if (neverPaid.length) where.bookingId = { notIn: neverPaid.map((b) => b.id) }

      const [invoices, total] = await Promise.all([
        prisma.invoice.findMany({
          where,
          skip,
          take,
          orderBy: { createdAt: 'desc' },
        }),
        prisma.invoice.count({ where }),
      ])

      return paginatedResponse(
        invoices,
        buildPaginationMeta(total, page, limit),
        'invoices',
      )

    } catch (error) {
      console.error('[GET /api/invoices]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}