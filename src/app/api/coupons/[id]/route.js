import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { readCouponInput, canManageCoupon } from '@/lib/utils/couponInput'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function GET(request, { params }) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    const { id } = await params

    const coupon = await prisma.coupon.findUnique({ where: { id } })
    if (!coupon) return errorResponse('Coupon not found', 'NOT_FOUND', 404)

    if (!(await canManageCoupon(user, coupon)) && user.role !== 'regional_manager')
      return errorResponse('Access denied', 'FORBIDDEN', 403)
    return successResponse(coupon)
  } catch (err) {
    return apiError(err, 'Failed to fetch coupon')
  }
}

export async function PUT(request, { params }) {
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

    const body = await request.json()
    const updated = await prisma.coupon.update({ where: { id }, data: readCouponInput(body, coupon) })
    return successResponse(updated, 'Coupon updated')
  } catch (err) {
    return apiError(err, 'Failed to update coupon')
  }
}

export async function DELETE(request, { params }) {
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

    await prisma.coupon.update({ where: { id }, data: { isActive: false } })
    return successResponse(null, 'Coupon deleted')
  } catch (err) {
    return apiError(err, 'Failed to delete coupon')
  }
}