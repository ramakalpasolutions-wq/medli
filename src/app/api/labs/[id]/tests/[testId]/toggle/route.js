import { prisma } from '@/lib/prisma'
import { apiError } from '@/lib/utils/apiError'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'
import { guardLabManager } from '@/lib/middleware/guards'
import { updateLabTest } from '@/lib/utils/testInput'

export function OPTIONS() { return handleOptions() }

// PATCH /api/labs/[id]/tests/[testId]/toggle  { isActive }
export async function PATCH(request, { params }) {
  try {
    const { id: labId, testId } = await params
    const guard = await guardLabManager(request, labId)
    if (guard.response) return guard.response

    const body = await request.json()
    const test = await prisma.test.findFirst({ where: { id: testId, labId } })
    if (!test) return errorResponse('Test not found in this lab', 'NOT_FOUND', 404)

    const isActive = body.isActive === undefined ? !test.isActive : Boolean(body.isActive)
    return successResponse(await updateLabTest(test, { isActive }))
  } catch (error) {
    console.error('[Lab Test Toggle]', error?.message)
    return apiError(error, 'Failed to update test')
  }
}
