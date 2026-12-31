import { prisma } from '@/lib/prisma'
import { apiError } from '@/lib/utils/apiError'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'
import { guardLabManager } from '@/lib/middleware/guards'
import { syncTemplatesToLab } from '@/lib/utils/testInput'

export function OPTIONS() { return handleOptions() }

// POST /api/labs/[id]/tests/sync — add default tests the lab doesn't have yet
export async function POST(request, { params }) {
  try {
    const { id: labId } = await params
    const guard = await guardLabManager(request, labId)
    if (guard.response) return guard.response

    const lab = await prisma.lab.findUnique({ where: { id: labId }, select: { id: true } })
    if (!lab) return errorResponse('Lab not found', 'NOT_FOUND', 404)

    const templates = await prisma.testTemplate.findMany({ where: { isActive: true } })
    const synced = await syncTemplatesToLab(labId, templates)
    return successResponse({ synced }, `Synced ${synced} new default tests`)
  } catch (error) {
    console.error('[Lab Test Sync]', error?.message)
    return apiError(error, 'Failed to sync tests')
  }
}
