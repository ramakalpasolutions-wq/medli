import { after } from 'next/server'
import { apiError } from '@/lib/utils/apiError'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import { logAdminAction } from '@/lib/middleware/audit.middleware'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'
import { createMeetRoom, meetStatus, removeConnection, visitsWithoutLink } from '@/lib/services/google-meet.service'
import { ensureMeetLink } from '@/lib/services/meet-link.service'
import { callbackUrl } from './urls'

export const dynamic = 'force-dynamic'

export function OPTIONS() {
  return handleOptions()
}

async function superAdmin(request) {
  const user = await verifyAuth(request)
  checkRole(user, 'super_admin')
  return user
}

/** Is Google Meet working, and is anyone waiting for a link? */
export async function GET(request) {
  try {
    await superAdmin(request)
    const [status, waiting] = await Promise.all([meetStatus(), visitsWithoutLink()])
    return successResponse({
      ...status,
      hasClient:   Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET),
      callbackUrl: callbackUrl(request),
      waiting:     waiting.length,
    })
  } catch (error) {
    return apiError(error, 'Could not read the Google Meet status')
  }
}

/** Make a real test link, and the links of visits that are waiting for one. */
export async function POST(request) {
  try {
    await superAdmin(request)
    const room = await createMeetRoom()
    const waiting = await visitsWithoutLink()
    after(async () => {
      for (const visit of waiting) {
        await ensureMeetLink(visit.id).catch((error) => console.error('[Meet]', visit.bookingId, error?.message))
      }
    })
    return successResponse({ ...room, creating: waiting.length }, 'Google Meet works')
  } catch (error) {
    if (error?.name === 'MeetSetupError') return errorResponse(error.message, 'MEET_NOT_READY', 409)
    console.error('[Google Meet test]', error?.message)
    return errorResponse(error?.message || 'Google Meet did not work', 'MEET_FAILED', 502)
  }
}

export async function DELETE(request) {
  try {
    const user = await superAdmin(request)
    await removeConnection()
    logAdminAction(request, user, 'GOOGLE_MEET_DISCONNECTED', 'PlatformSetting', null, {}).catch(() => {})
    return successResponse(null, 'Google disconnected')
  } catch (error) {
    return apiError(error, 'Could not disconnect Google')
  }
}
