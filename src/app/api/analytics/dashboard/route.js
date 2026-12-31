import { apiError } from '@/lib/utils/apiError'
import { NextResponse } from 'next/server'
import { prisma }       from '@/lib/prisma'
import { verifyAuth }   from '@/lib/middleware/auth.middleware'
import { checkRole }    from '@/lib/middleware/rbac.middleware'
import { getDateRange } from '@/lib/utils/helpers'
import { REVENUE_BOOKING_WHERE, OPEN_SETTLEMENT_STATUSES } from '@/lib/utils/payout'
import { getRegionScope, bookingsInScope, entitiesInScope } from '@/lib/utils/regionScope'
import { cache }        from '@/lib/cache'
import {
  successResponse,
  errorResponse,
  handleOptions,
} from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function GET(request) {
  return verifyAuth(request, async (req, user) => {
    try {
      checkRole(user, 'super_admin', 'regional_manager')

      const cacheKey = `analytics:dashboard:${user.role}:${user.userId}`
      const cached   = await cache.get(cacheKey)
      if (cached) return successResponse(cached)

      const { from: today } = getDateRange('today') // midnight in India

      // Regional managers see their own region's numbers only.
      const scope       = await getRegionScope(user)
      const inBookings  = scope ? bookingsInScope(scope) : {}
      const inHospitals = scope ? { id: { in: scope.hospitalIds } } : {}
      const inLabs      = scope ? { id: { in: scope.labIds } } : {}
      const inDoctors   = scope ? { hospitalId: { in: scope.hospitalIds } } : {}
      const inMoney     = scope ? entitiesInScope(scope) : {}

      // ── Overview counts ─────────────────────────────────────────────
      const [
        totalUsers,
        totalHospitals,
        totalLabs,
        totalDoctors,
        totalBookings,
        confirmedBookings,
      ] = await Promise.all([
        scope
          ? prisma.booking.findMany({ where: inBookings, distinct: ['userId'], select: { userId: true } }).then((r) => r.length)
          : prisma.user.count(),
        prisma.hospital.count({ where: { ...inHospitals, isApproved: true } }),
        prisma.lab.count({ where: { ...inLabs, isApproved: true } }),
        prisma.doctor.count({ where: { ...inDoctors, isVerified: true } }),
        prisma.booking.count({ where: inBookings }),
        prisma.booking.count({ where: { ...inBookings, status: 'confirmed' } }),
      ])

      // ── Today stats ─────────────────────────────────────────────────
      const [todayBookings, todayRevenue] = await Promise.all([
        prisma.booking.count({
          where: { ...inBookings, createdAt: { gte: today } },
        }),
        prisma.booking.findMany({
          where:  {
            ...inBookings,
            ...REVENUE_BOOKING_WHERE,
            createdAt: { gte: today },
          },
          select: { totalAmount: true },
        }).then((b) => b.reduce((s, x) => s + (Number(x.totalAmount) || 0), 0)),
      ])

      // ── Alerts ──────────────────────────────────────────────────────
      const [
        pendingHospitals,
        pendingLabs,
        pendingSettlements,
        pendingRefunds,
      ] = await Promise.all([
        prisma.hospital.count({ where: { ...inHospitals, isApproved: false } }),
        prisma.lab.count({ where: { ...inLabs, isApproved: false } }),
        prisma.settlement.count({ where: { ...inMoney, status: { in: OPEN_SETTLEMENT_STATUSES } } }),
        scope ? 0 : prisma.refund.count({ where: { status: { in: ['pending', 'processing', 'failed'] } } }),
      ])

      // ── Recent bookings ─────────────────────────────────────────────
      const recentBookingsRaw = await prisma.booking.findMany({
        where:   inBookings,
        take:    10,
        orderBy: { createdAt: 'desc' },
        select: {
          id:          true,
          bookingId:   true,
          userId:      true,
          type:        true,
          status:      true,
          totalAmount: true,
          createdAt:   true,
        },
      })

      // Attach user names
      const userIds = [...new Set(recentBookingsRaw.map((b) => b.userId))]
      const users   = await prisma.user.findMany({
        where:  { id: { in: userIds } },
        select: { id: true, name: true },
      })
      const userMap = Object.fromEntries(users.map((u) => [u.id, u.name]))

      const recentBookings = recentBookingsRaw.map((b) => ({
        ...b,
        userName: userMap[b.userId] || 'Unknown',
      }))

      // ── Bookings by status ──────────────────────────────────────────
      const statusGroups = await prisma.booking.groupBy({
        by:      ['status'],
        where:   inBookings,
        _count:  { status: true },
      })
      const bookingsByStatus = statusGroups.map((g) => ({
        status: g.status,
        count:  g._count.status,
      }))

      const result = {
        overview: {
          totalUsers,
          totalHospitals,
          totalLabs,
          totalDoctors,
          totalBookings,
          confirmedBookings,
        },
        today: {
          bookings: todayBookings,
          revenue:  todayRevenue,
        },
        alerts: {
          pendingHospitals,
          pendingLabs,
          pendingSettlements,
          pendingRefunds,
        },
        recentBookings,
        bookingsByStatus,
      }

      // Short cache: enough for a burst of refreshes, never stale for long
      await cache.set(cacheKey, result, 15)

      return successResponse(result)

    } catch (error) {
      console.error('[GET /api/analytics/dashboard]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}