import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import { updateLabTest } from '@/lib/utils/testInput'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

export async function GET(request, { params }) {
  try {
    const { id } = await params

    const test = await prisma.test.findUnique({ where: { id } })
    if (!test) {
      return errorResponse('Test not found', 'NOT_FOUND', 404)
    }

    return successResponse(test)
  } catch (err) {
    console.error('[Test GET]', err.message)
    return apiError(err, 'Failed to fetch test')
  }
}

export async function PUT(request, { params }) {
  try {
    const { id } = await params
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    checkRole(user, 'super_admin', 'lab_admin')

    const test = await prisma.test.findUnique({ where: { id } })
    if (!test) {
      return errorResponse('Test not found', 'NOT_FOUND', 404)
    }

    if (user.role === 'lab_admin') {
      const lab = await prisma.lab.findUnique({ where: { id: test.labId } })
      if (!lab || lab.adminUserId !== user.id) {
        return errorResponse('Access denied', 'FORBIDDEN', 403)
      }
    }

    const body = await request.json()
    const updated = await updateLabTest(test, body)

    return successResponse(updated, 'Test updated')
  } catch (err) {
    console.error('[Test PUT]', err.message)
    return apiError(err, 'Failed to update test')
  }
}

export async function DELETE(request, { params }) {
  try {
    const { id } = await params
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    checkRole(user, 'super_admin', 'lab_admin')

    const test = await prisma.test.findUnique({ where: { id } })
    if (!test) {
      return errorResponse('Test not found', 'NOT_FOUND', 404)
    }

    if (user.role === 'lab_admin') {
      const lab = await prisma.lab.findUnique({ where: { id: test.labId } })
      if (!lab || lab.adminUserId !== user.id) {
        return errorResponse('Access denied', 'FORBIDDEN', 403)
      }
    }

    // Soft delete
    const updated = await prisma.test.update({
      where: { id },
      data: { isActive: false },
    })

    return successResponse(updated, 'Test deactivated')
  } catch (err) {
    console.error('[Test DELETE]', err.message)
    return apiError(err, 'Failed to delete test')
  }
}