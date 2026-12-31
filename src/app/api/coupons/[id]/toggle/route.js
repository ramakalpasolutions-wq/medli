import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { canManageCoupon } from '@/lib/utils/couponInput'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function PATCH(request, { params }) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    const { id } = await params

    if (!['super_admin', 'hospital_admin', 'lab_admin'].includes(user.role))
      return errorResponse('Access denied', 'FORBIDDEN', 403)

    const coupon = await prisma.coupon.findUnique({ where: { id } })
    if (!coupon) return errorResponse('Coupon not found', 'NOT_FOUND', 404)
    if (!(await canManageCoupon(user, coupon)))
      return errorResponse('Access denied', 'FORBIDDEN', 403)

    const updated = await prisma.coupon.update({
      where: { id },
      data: { isActive: !coupon.isActive },
    })

    return successResponse(updated, `Coupon ${updated.isActive ? 'activated' : 'deactivated'}`)
  } catch (err) {
    return apiError(err, 'Failed to toggle coupon')
  }
}