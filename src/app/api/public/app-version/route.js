import { prisma } from '@/lib/prisma'
import { successResponse, handleOptions } from '@/lib/utils/apiResponse'

export const dynamic = 'force-dynamic'

const DEFAULT_APP_VERSION = {
  minVersion: '1.0.0',
  latestVersion: '1.0.0',
  storeUrls: {},
}

export function OPTIONS() {
  return handleOptions()
}

/*
 * Public: the native app calls this on launch to decide whether to force
 * (below minVersion) or suggest (below latestVersion) an update.
 * Configured through PlatformSetting key `app_version`.
 */
export async function GET() {
  let value = null

  try {
    const setting = await prisma.platformSetting.findUnique({
      where: { key: 'app_version' },
      select: { value: true },
    })
    value = setting?.value
  } catch (error) {
    // Never block app launch on this check: fall back to defaults.
    console.error('[GET /api/public/app-version]', error?.message)
  }

  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const storeUrls =
    v.storeUrls && typeof v.storeUrls === 'object' && !Array.isArray(v.storeUrls)
      ? v.storeUrls
      : {}

  return successResponse({
    minVersion:
      typeof v.minVersion === 'string' ? v.minVersion : DEFAULT_APP_VERSION.minVersion,
    latestVersion:
      typeof v.latestVersion === 'string' ? v.latestVersion : DEFAULT_APP_VERSION.latestVersion,
    storeUrls: {
      ...(typeof storeUrls.android === 'string' ? { android: storeUrls.android } : {}),
      ...(typeof storeUrls.ios === 'string' ? { ios: storeUrls.ios } : {}),
    },
  })
}
