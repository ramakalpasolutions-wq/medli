import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { updateLabTest } from '@/lib/utils/testInput'
import { guardLabManager } from '@/lib/middleware/guards'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

// PATCH /api/labs/[id]/tests/[testId]
export async function PATCH(request, { params }) {
  try {
    const { id: labId, testId } = await params

    const guard = await guardLabManager(request, labId)
    if (guard.response) return guard.response
    const body = await request.json()

    const existingTest = await prisma.test.findFirst({
      where: { id: testId, labId }
    })

    if (!existingTest) {
      return errorResponse('Test not found in this lab', 'NOT_FOUND', 404)
    }

    // Default tests keep MEDLI's name and details; the lab sets the price
    // and whether it offers them.
    const allowed = existingTest.isCustom
      ? body
      : { price: body.price, discountedPrice: body.discountedPrice, isActive: body.isActive }
    const updated = await updateLabTest(existingTest, allowed)

    return successResponse({
      message: 'Test updated successfully',
      test: updated
    })

  } catch (err) {
    console.error('[Lab Test Update PATCH]', err.message)
    return apiError(err, 'Failed to update test config')
  }
}