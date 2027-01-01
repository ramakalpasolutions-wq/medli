import { NextResponse } from 'next/server'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { logAdminAction } from '@/lib/middleware/audit.middleware'
import { saveConnection } from '@/lib/services/google-meet.service'
import { STATE_COOKIE, adminPage, callbackUrl } from '../urls'

export const dynamic = 'force-dynamic'

/** Google sends the super admin back here. */
export async function GET(request) {
  const back = (result) => {
    const response = NextResponse.redirect(adminPage(request, result))
    response.cookies.set(STATE_COOKIE, '', { maxAge: 0, path: '/api/admin/google-meet' })
    return response
  }

  const user = await verifyAuth(request).catch(() => null)
  if (user?.role !== 'super_admin') return back({ error: 'Your login ran out. Log in and connect again.' })

  const query = new URL(request.url).searchParams
  const state = request.cookies.get(STATE_COOKIE)?.value
  if (!state || state !== query.get('state')) return back({ error: 'The connection ran out. Please connect again.' })
  if (query.get('error') || !query.get('code')) return back({ error: 'Google access was not given.' })

  try {
    const { account } = await saveConnection({ code: query.get('code'), redirectUri: callbackUrl(request) })
    logAdminAction(request, user, 'GOOGLE_MEET_CONNECTED', 'PlatformSetting', null, { account }).catch(() => {})
    return back({ connected: '1' })
  } catch (error) {
    console.error('[Google Meet connect]', error?.message)
    return back({ error: error?.name === 'MeetSetupError' ? error.message : 'Could not connect Google. Please try again.' })
  }
}
