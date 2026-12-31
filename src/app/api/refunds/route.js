import { apiError } from '@/lib/utils/apiError'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { canManageHospital, canManageLab } from '@/lib/utils/entityAccess'

export async function GET(req) {
  try {
    const user = await verifyAuth(req)
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Authentication required' },
        { status: 401 }
      )
    }

    const { searchParams } = new URL(req.url)

    const page = Math.max(parseInt(searchParams.get('page') || '1', 10), 1)
    const limit = Math.max(parseInt(searchParams.get('limit') || '20', 10), 1)
    const status = (searchParams.get('status') || '').trim()
    const bookingId = (searchParams.get('bookingId') || '').trim()
    const dateFrom = (searchParams.get('dateFrom') || '').trim()
    const dateTo = (searchParams.get('dateTo') || '').trim()
    const skip = (page - 1) * limit

    const where = {}

    // Booking detail views request the refund for one booking. Without this
    // filter Prisma returns the globally newest refund, which can make an
    // unrelated booking appear refunded in the app and web UI.
    if (bookingId) {
      where.bookingId = bookingId
    }

    // Who may see which refunds:
    //   super admin → all
    //   with bookingId → the patient, or the hospital/lab admin of that booking
    //   otherwise → only the caller's own refunds
    if (user.role !== 'super_admin') {
      if (bookingId) {
        const booking = await prisma.booking.findUnique({
          where:  { id: bookingId },
          select: { userId: true, hospitalId: true, labId: true },
        }).catch(() => null)

        const allowed =
          booking &&
          (booking.userId === user.id ||
            (booking.hospitalId && (await canManageHospital(user, booking.hospitalId))) ||
            (booking.labId && (await canManageLab(user, booking.labId))))

        if (!allowed) {
          return NextResponse.json(
            { success: false, error: 'Access denied' },
            { status: 403 }
          )
        }
      } else {
        where.userId = user.id
      }
    }

    if (status && status !== 'all') {
      where.status = status
    }

    if (dateFrom || dateTo) {
      where.createdAt = {}
      if (dateFrom) where.createdAt.gte = new Date(`${dateFrom}T00:00:00.000Z`)
      if (dateTo) where.createdAt.lte = new Date(`${dateTo}T23:59:59.999Z`)
    }

    const [refunds, total] = await Promise.all([
      prisma.refund.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.refund.count({ where }),
    ])

    // cancelledBy holds a user id; show who that is.
    const byIds = [...new Set(refunds.map((r) => r.cancelledBy))].filter((v) => /^[a-f\d]{24}$/i.test(v || ''))
    const people = byIds.length
      ? await prisma.user.findMany({ where: { id: { in: byIds } }, select: { id: true, name: true } })
      : []
    const nameOf = Object.fromEntries(people.map((p) => [p.id, p.name]))

    return NextResponse.json({
      success: true,
      data: {
        refunds: refunds.map((r) => ({
          ...r,
          cancelledByName: r.cancelledBy === r.userId ? 'Patient' : nameOf[r.cancelledBy] || null,
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(Math.ceil(total / limit), 1),
        },
      },
    })
  } catch (error) {
    console.error('[GET /api/refunds] error:', error)
    return apiError(error, 'Failed to fetch refunds')
  }
}
