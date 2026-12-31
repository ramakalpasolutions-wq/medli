import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { canViewEntityRecord } from '@/lib/utils/entityAccess'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function GET(request, { params }) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    const { id } = await params

    const invoice = await prisma.invoice.findUnique({ where: { id } })
    if (!invoice) return errorResponse('Invoice not found', 'NOT_FOUND', 404)

    if (invoice.userId !== user.id && !(await canViewEntityRecord(user, invoice)))
      return errorResponse('Access denied', 'FORBIDDEN', 403)

    return successResponse(invoice)
  } catch (err) {
    console.error('[Invoice GET]', err.message)
    return apiError(err, 'Failed to fetch invoice')
  }
}