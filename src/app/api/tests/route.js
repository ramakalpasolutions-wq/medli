import { apiError } from '@/lib/utils/apiError'
import { prisma }     from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { canManageLab } from '@/lib/utils/entityAccess'
import { createLabTest } from '@/lib/utils/testInput'
import { checkRole }  from '@/lib/middleware/rbac.middleware'
import {
  getPaginationParams,
  buildPaginationMeta,
  escapeSearch,
} from '@/lib/utils/helpers'
import { sanitizeInput } from '@/lib/utils/validators'
import {
  successResponse,
  errorResponse,
  handleOptions,
  paginatedResponse,
} from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url)
    const search = sanitizeInput(searchParams.get('search') || '')
    const labId  = searchParams.get('labId') || ''

    const { page, limit, skip, take } = getPaginationParams(
      searchParams.get('page'),
      searchParams.get('limit'),
    )

    // The lab itself can also list the tests it removed, to offer them again.
    const where = { isActive: true }
    if (searchParams.get('includeInactive') === 'true' && labId) {
      const user = await verifyAuth(request)
      if (await canManageLab(user, labId)) {
        if (searchParams.get('isActive') === 'false') where.isActive = false
        else delete where.isActive
      }
    }
    if (labId)  where.labId = labId
    if (search) {
      where.OR = [
        { name:     { contains: escapeSearch(search), mode: 'insensitive' } },
        { category: { contains: escapeSearch(search), mode: 'insensitive' } },
        { code:     { contains: escapeSearch(search), mode: 'insensitive' } },
      ]
    }

    const [tests, total] = await Promise.all([
      prisma.test.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.test.count({ where }),
    ])

    return paginatedResponse(
      tests,
      buildPaginationMeta(total, page, limit),
      'tests',
    )

  } catch (error) {
    console.error('[GET /api/tests]', error)
    return apiError(error, 'Something went wrong. Please try again.')
  }
}

export async function POST(request) {
  return verifyAuth(request, async (req, user) => {
    try {
      checkRole(user, 'super_admin', 'lab_admin')

      const body = await request.json()
      if (!body.labId) return errorResponse('Lab ID is required', 400)
      if (!(await canManageLab(user, body.labId))) {
        return errorResponse('You can add tests to your own lab only', 'FORBIDDEN', 403)
      }

      const test = await createLabTest(body.labId, body)

      return successResponse(test, 'Test created', 201)

    } catch (error) {
      console.error('[POST /api/tests]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}