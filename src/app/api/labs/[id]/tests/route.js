import { escapeSearch } from '@/lib/utils/helpers'
import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { createLabTest } from '@/lib/utils/testInput'
import { guardLabManager } from '@/lib/middleware/guards'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

// GET /api/labs/[id]/tests
export async function GET(request, { params }) {
  try {
    const { id: labId } = await params
    const { searchParams } = new URL(request.url)

    const idsParam = searchParams.get('ids')
    const activeOnly = searchParams.get('activeOnly') === 'true'
    const category = searchParams.get('category')
    const search = searchParams.get('search')

    const lab = await prisma.lab.findUnique({ where: { id: labId }, select: { id: true } })
    if (!lab) {
      return errorResponse('Lab not found', 'NOT_FOUND', 404)
    }

    // Build filter
    const where = { labId }

    if (activeOnly) {
      where.isActive = true
    }

    if (idsParam) {
      const idsArray = idsParam.split(',').map((s) => s.trim()).filter(Boolean)
      if (idsArray.length > 0) {
        where.id = { in: idsArray }
      }
    }

    if (category) {
      where.category = category
    }

    if (search) {
      where.OR = [
        { name: { contains: escapeSearch(search), mode: 'insensitive' } },
        { code: { contains: escapeSearch(search), mode: 'insensitive' } }
      ]
    }

    const tests = await prisma.test.findMany({
      where,
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    })

    // Group items for display
    const grouped = {}
    tests.forEach((test) => {
      const cat = test.category || 'Uncategorized'
      if (!grouped[cat]) grouped[cat] = { category: cat, tests: [] }
      grouped[cat].tests.push(test)
    })

    return successResponse({
      tests,
      grouped: Object.values(grouped),
      totalTests: tests.length,
    })

  } catch (err) {
    console.error('[Lab Tests GET Error]', err.message)
    return apiError(err, 'Failed to fetch tests')
  }
}

// POST /api/labs/[id]/tests -> Create completely Custom Test
export async function POST(request, { params }) {
  try {
    const { id: labId } = await params

    const guard = await guardLabManager(request, labId)
    if (guard.response) return guard.response
    const body = await request.json()

    const newTest = await createLabTest(labId, { ...body, category: body.category || 'Custom tests' })

    return successResponse({
      message: 'Custom test created successfully',
      test: newTest
    }, 'Custom test created successfully', 201)

  } catch (err) {
    console.error('[Lab Tests POST Error]', err.message)
    return apiError(err, 'Failed to create custom test')
  }
}