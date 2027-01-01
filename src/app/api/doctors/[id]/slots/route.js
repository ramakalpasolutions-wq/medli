import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { cache } from '@/lib/cache'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { doctorSlots, istDate } from '@/lib/utils/slotRules'
import { SLOT_HOLD_MS } from '@/lib/services/slot-guard.service'

export function OPTIONS() {
  return handleOptions()
}

export async function GET(request, { params }) {
  try {
    const { id }           = await params
    const { searchParams } = new URL(request.url)
    const dateStr          = searchParams.get('date')

    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return errorResponse('date query param required (YYYY-MM-DD)', 'VALIDATION_ERROR', 400)
    }

    // ✅ Get logged-in user (null if guest)
    let currentUserId = null
    try {
      const user    = await verifyAuth(request)
      currentUserId = user?.userId || user?.id || null
    } catch (_) {}

    const isToday  = dateStr === istDate()
    const cacheKey = `slots:${id}:${dateStr}`

    if (!isToday && !currentUserId) {
      const cached = await cache.get(cacheKey)
      if (cached) return successResponse(cached, 'From cache')
    }

    const doctor = await prisma.doctor.findUnique({ where: { id } })
    if (!doctor) {
      return errorResponse('Doctor not found', 'NOT_FOUND', 404)
    }

    const { leave, slots: working } = doctorSlots(doctor, dateStr)
    const closed = !doctor.isActive || !doctor.isVerified

    if (leave || closed || working.length === 0) {
      const result = {
        doctorId:   id,
        date:       dateStr,
        ...(leave || closed ? { exception: true, reason: leave || 'This doctor is not taking bookings right now' } : {}),
        hourBlocks: [],
        summary:    { totalSlots: 0, bookedSlots: 0, availableSlots: 0 },
      }
      await cache.set(cacheKey, result, 30)
      return successResponse(result)
    }

    // Times already past can't be booked, so they aren't offered.
    const now = new Date()
    const allSlots = working
      .map((slot) => ({
        ...slot,
        start:      new Date(`${dateStr}T${slot.startTime}:00+05:30`),
        end:        new Date(`${dateStr}T${slot.endTime}:00+05:30`),
        hour:       Number(slot.startTime.slice(0, 2)),
        slotStatus: 'available',
        expiresAt:  null,
        isOwner:    false,
      }))
      .filter((slot) => slot.start > now)

    // Query bookings
    const dayStart = new Date(dateStr + 'T00:00:00.000+05:30')
    const dayEnd   = new Date(dateStr + 'T23:59:59.999+05:30')

    // Everything that stops someone else booking: paid visits, and unpaid
    // ones still inside their hold. Same rule as the booking check itself.
    const holdFrom = new Date(Date.now() - SLOT_HOLD_MS)
    const taken = await prisma.booking.findMany({
      where: {
        doctorId:  id,
        startTime: { lte: dayEnd },
        endTime:   { gte: dayStart },
        OR: [
          { status: { in: ['confirmed', 'completed'] } },
          { status: { in: ['created', 'pending_payment'] }, createdAt: { gte: holdFrom } },
          { status: { in: ['created', 'pending_payment'] }, slotClaimedAt: { gte: new Date(0) } },
        ],
      },
      select: { startTime: true, endTime: true, status: true, createdAt: true, userId: true },
    })

    for (const slot of allSlots) {
      const match = taken.find((b) => b.startTime < slot.end && b.endTime > slot.start)
      if (!match) continue
      const held = ['created', 'pending_payment'].includes(match.status)
      slot.slotStatus = held ? 'occupied' : 'booked'
      slot.expiresAt  = held ? new Date(match.createdAt.getTime() + SLOT_HOLD_MS).toISOString() : null
      slot.isOwner    = !!currentUserId && match.userId === currentUserId
    }

    // Group into hour blocks
    const hourMap = {}
    allSlots.forEach((slot) => {
      if (!hourMap[slot.hour]) {
        hourMap[slot.hour] = {
          hour:              slot.hour,
          hourLabel:         `${String(slot.hour).padStart(2, '0')}:00`,
          slots:             [],
          totalSlots:        0,
          bookedSlots:       0,
          availableSlots:    0,
          availabilityLabel: '',
          availabilityColor: '',
        }
      }
      hourMap[slot.hour].slots.push({
        startTime:  slot.startTime,
        endTime:    slot.endTime,
        slotStatus: slot.slotStatus,
        expiresAt:  slot.expiresAt,
        isOwner:    slot.isOwner,
      })
    })

    const hourBlocks = Object.values(hourMap)
      .sort((a, b) => a.hour - b.hour)
      .map((block) => {
        block.totalSlots     = block.slots.length
        block.bookedSlots    = block.slots.filter((s) => s.slotStatus !== 'available').length
        block.availableSlots = block.totalSlots - block.bookedSlots

        if (block.availableSlots >= 4) {
          block.availabilityLabel = 'Available'
          block.availabilityColor = 'green'
        } else if (block.availableSlots >= 2) {
          block.availabilityLabel = 'Filling Fast'
          block.availabilityColor = 'yellow'
        } else if (block.availableSlots === 1) {
          block.availabilityLabel = 'Almost Full'
          block.availabilityColor = 'red'
        } else {
          block.availabilityLabel = 'Full'
          block.availabilityColor = 'grey'
        }

        return block
      })

    const summary = {
      totalSlots:     allSlots.length,
      bookedSlots:    allSlots.filter((s) => s.slotStatus !== 'available').length,
      availableSlots: allSlots.filter((s) => s.slotStatus === 'available').length,
    }

    const result = { doctorId: id, date: dateStr, hourBlocks, summary }

    if (!isToday && !currentUserId) {
      await cache.set(cacheKey, result, 30)
    }

    return successResponse(result)
  } catch (err) {
    console.error('[Doctor Slots]', err.message)
    return apiError(err, 'Failed to fetch slots')
  }
}