import { apiError } from '@/lib/utils/apiError'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import { deleteFromR2 } from '@/lib/utils/cloudflare'
import { canDeleteKey } from '@/lib/utils/entityAccess'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function DELETE(request) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    checkRole(user, 'super_admin', 'hospital_admin', 'lab_admin')

    const body = await request.json()
    if (!body.key) return errorResponse('key is required', 'VALIDATION_ERROR', 400)

    // Admins may only delete files that belong to their own hospital/lab.
    if (!(await canDeleteKey(user, body.key))) {
      return errorResponse('Access denied', 'FORBIDDEN', 403)
    }

    const result = await deleteFromR2(body.key)
    return successResponse(result, 'File deleted')
  } catch (err) {
    console.error('[File Delete]', err.message)
    return apiError(err, 'Failed to delete file')
  }
}