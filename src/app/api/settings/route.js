import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import {
  SETTING_DEFAULTS,
  PUBLIC_SETTING_KEYS,
  mergeSetting,
  validateSetting,
} from '@/lib/utils/platformSettings'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

export async function GET(request) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)

    const { searchParams } = new URL(request.url)
    const category = searchParams.get('category')
    const key      = searchParams.get('key')
    const isSuper  = user.role === 'super_admin'
    const readable = (k) => k !== 'google_meet' && (isSuper || PUBLIC_SETTING_KEYS.includes(k))

    // Values are merged over the defaults, so the screen always shows the
    // numbers that are really in force.
    const shown = (row) => (SETTING_DEFAULTS[row.key] ? { ...row, value: mergeSetting(row.key, row.value) } : row)

    if (key) {
      if (!readable(key)) return errorResponse('Access denied', 'FORBIDDEN', 403)
      const setting = await prisma.platformSetting.findUnique({ where: { key } })
      return successResponse(shown(setting || { key, value: {}, category: category || null }))
    }

    const saved = await prisma.platformSetting.findMany({
      where:   category ? { category } : {},
      orderBy: { key: 'asc' },
    })
    const unsaved = category
      ? []
      : Object.keys(SETTING_DEFAULTS)
          .filter((k) => !saved.some((row) => row.key === k))
          .map((k) => ({ key: k, value: {}, category: null }))

    return successResponse([...saved, ...unsaved].filter((row) => readable(row.key)).map(shown))
  } catch (err) {
    console.error('[Settings GET]', err.message)
    return apiError(err, 'Failed to fetch settings')
  }
}

export async function PUT(request) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    checkRole(user, 'super_admin')

    const body = await request.json()
    const { key, value, category } = body

    if (!key || value === undefined) {
      return errorResponse('key and value are required', 'VALIDATION_ERROR', 400)
    }

    if (key === 'google_meet') return errorResponse('Use Super Admin → Google Meet', 'FORBIDDEN', 403)

    const invalid = validateSetting(key, value)
    if (invalid) return errorResponse(invalid, 'VALIDATION_ERROR', 400)

    const setting = await prisma.platformSetting.upsert({
      where: { key },
      update: {
        value,
        category:  category || null,
        updatedBy: user.id,
      },
      create: {
        key,
        value,
        category:  category || null,
        updatedBy: user.id,
      },
    })

    return successResponse(setting, 'Setting saved')
  } catch (err) {
    console.error('[Settings PUT]', err.message)
    return apiError(err, 'Failed to save setting')
  }
}