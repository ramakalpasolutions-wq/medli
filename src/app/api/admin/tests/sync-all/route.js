import { prisma } from '@/lib/prisma'
import { apiError } from '@/lib/utils/apiError'
import { successResponse, handleOptions } from '@/lib/utils/apiResponse'
import { guardSuperAdmin } from '@/lib/middleware/guards'
import { syncTemplatesToLab } from '@/lib/utils/testInput'

export function OPTIONS() { return handleOptions() }

// POST /api/admin/tests/sync-all — after new default tests are uploaded
export async function POST(request) {
  try {
    const guard = await guardSuperAdmin(request)
    if (guard.response) return guard.response

    const [labs, templates] = await Promise.all([
      prisma.lab.findMany({ select: { id: true } }),
      prisma.testTemplate.findMany({ where: { isActive: true } }),
    ])
    let synced = 0
    for (const lab of labs) synced += await syncTemplatesToLab(lab.id, templates)
    return successResponse({ synced, labs: labs.length }, `Synced ${synced} tests across ${labs.length} labs`)
  } catch (error) {
    console.error('[Test Sync All]', error?.message)
    return apiError(error, 'Failed to sync tests')
  }
}
