import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/utils/platformSettings'
import { cache } from '@/lib/cache'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import {
  successResponse,
  errorResponse,
  handleOptions,
} from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const minutes = (time) => {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

function isValidTime(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(value)
}

function normalizeAvailability(list, defaultMinutes) {
  return list
    .filter(Boolean)
    .map((item) => ({
      dayOfWeek:    Number(item.dayOfWeek),
      startTime:    item.startTime,
      endTime:      item.endTime,
      slotDuration: Number(item.slotDuration ?? defaultMinutes),
    }))
}

// ✅ FIXED — now includes startTime, endTime, available
function normalizeExceptions(list = []) {
  return list
    .filter((item) => item?.date)
    .map((item) => ({
      date:      new Date(item.date),
      available: Boolean(item.available),
      reason:    item.reason || null,
      startTime: item.startTime || null,   // ✅ was missing
      endTime:   item.endTime   || null,   // ✅ was missing
    }))
}

function validateAvailability(list) {
  if (!Array.isArray(list)) {
    return 'availability must be an array'
  }

  for (const item of list) {
    if (typeof item !== 'object' || item === null) {
      return 'Each availability item must be an object'
    }

    if (
      !Number.isFinite(Number(item.dayOfWeek)) ||
      Number(item.dayOfWeek) < 0 ||
      Number(item.dayOfWeek) > 6
    ) {
      return 'dayOfWeek must be a number between 0 and 6'
    }

    if (!isValidTime(item.startTime) || !isValidTime(item.endTime)) {
      return 'startTime and endTime must be in HH:mm format'
    }

    if (item.startTime >= item.endTime) {
      return 'startTime must be earlier than endTime'
    }

    if (item.slotDuration != null) {
      const slot = Number(item.slotDuration)
      if (!Number.isInteger(slot) || slot < 5 || slot > 240) {
        return 'Slot length must be 5 to 240 minutes'
      }
      if (slot > minutes(item.endTime) - minutes(item.startTime)) {
        return 'Slot length is longer than the working hours'
      }
    }
  }

  // Overlapping hours would offer the same time twice.
  const sorted = [...list].sort(
    (a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime)
  )
  for (let i = 1; i < sorted.length; i++) {
    const [prev, next] = [sorted[i - 1], sorted[i]]
    if (Number(prev.dayOfWeek) === Number(next.dayOfWeek) && next.startTime < prev.endTime) {
      return `${DAYS[next.dayOfWeek]}: ${prev.startTime}-${prev.endTime} and ${next.startTime}-${next.endTime} overlap`
    }
  }

  return null
}

function validateExceptions(list) {
  if (list == null) return null
  if (!Array.isArray(list)) return 'exceptions must be an array'

  for (const item of list) {
    if (!item?.date || Number.isNaN(new Date(item.date).getTime())) {
      return 'Each exception must have a valid date'
    }

    // ✅ Validate partial-day time range if provided
    if (item.startTime || item.endTime) {
      if (!isValidTime(item.startTime) || !isValidTime(item.endTime)) {
        return 'Exception startTime and endTime must be in HH:mm format'
      }
      if (item.startTime >= item.endTime) {
        return 'Exception startTime must be earlier than endTime'
      }
    }
  }

  return null
}

function validateConsultationTypes(list) {
  if (list == null) return null
  if (!Array.isArray(list)) return 'consultationTypes must be an array'

  const allowed  = ['offline', 'online']
  const invalid  = list.find((v) => !allowed.includes(v))
  if (invalid) return 'consultationTypes contains invalid value'

  return null
}

async function authorizeDoctorAccess(user, doctor) {
  if (user.role === 'doctor' && doctor.userId !== user.id) {
    throw new Error('Access denied')
  }

  if (user.role === 'hospital_admin') {
    const hospital = await prisma.hospital.findUnique({
      where:  { id: doctor.hospitalId },
      select: { adminUserId: true },
    })

    if (!hospital || hospital.adminUserId !== user.id) {
      throw new Error('Access denied')
    }
  }
}

export async function GET(request, context) {
  try {
    const { id } = await context.params
    const user   = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    checkRole(user, 'super_admin', 'hospital_admin', 'doctor')

    const doctor = await prisma.doctor.findUnique({
      where:  { id },
      select: {
        id:                true,
        userId:            true,
        hospitalId:        true,
        availability:      true,
        exceptions:        true,
        consultationTypes: true,
      },
    })

    if (!doctor) {
      return errorResponse('Doctor not found', 'NOT_FOUND', 404)
    }

    await authorizeDoctorAccess(user, doctor)

    return successResponse(
      {
        availability:      doctor.availability      || [],
        exceptions:        doctor.exceptions        || [],
        consultationTypes: doctor.consultationTypes || [],
      },
      'Availability fetched'
    )
  } catch (err) {
    console.error('[Doctor Availability][GET]', err)
    if (err.message === 'Authentication required') {
      return errorResponse(err.message, 'AUTH_ERROR', 401)
    }
    return apiError(err, 'Failed to fetch availability')
  }
}

export async function PUT(request, context) {
  try {
    const { id } = await context.params
    const user   = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    checkRole(user, 'super_admin', 'hospital_admin', 'doctor')

    const doctor = await prisma.doctor.findUnique({
      where:  { id },
      select: { id: true, userId: true, hospitalId: true },
    })

    if (!doctor) {
      return errorResponse('Doctor not found', 'NOT_FOUND', 404)
    }

    await authorizeDoctorAccess(user, doctor)

    const body = await request.json()

    const availabilityError = validateAvailability(body?.availability)
    if (availabilityError) {
      return errorResponse(availabilityError, 'VALIDATION_ERROR', 400)
    }

    const exceptionsError = validateExceptions(body?.exceptions)
    if (exceptionsError) {
      return errorResponse(exceptionsError, 'VALIDATION_ERROR', 400)
    }

    const consultError = validateConsultationTypes(body?.consultationTypes)
    if (consultError) {
      return errorResponse(consultError, 'VALIDATION_ERROR', 400)
    }

    const { defaultSlotDuration } = await getSetting('slot_rules')
    const updated = await prisma.doctor.update({
      where: { id },
      data: {
        availability:      normalizeAvailability(body.availability || [], defaultSlotDuration),
        exceptions:        normalizeExceptions(body.exceptions     || []),  // ✅ now saves hours
        consultationTypes: body.consultationTypes || [],
      },
      select: {
        id:                true,
        availability:      true,
        exceptions:        true,
        consultationTypes: true,
        updatedAt:         true,
      },
    })

    // ✅ FIXED — cache invalidation before return, no duplicate return
    try {
      if (typeof cache?.delPattern === 'function') {
        await cache.delPattern(`slots:${id}:*`)
      } else if (typeof cache?.del === 'function') {
        await cache.del(`slots:${id}`)
      }
    } catch (cacheErr) {
      console.error('[Doctor Availability][Cache Invalidate]', cacheErr)
    }

    return successResponse(updated, 'Availability updated')  // ✅ only one return

  } catch (err) {
    console.error('[Doctor Availability][PUT]', err)
    return apiError(err, 'Failed to update availability')
  }
}