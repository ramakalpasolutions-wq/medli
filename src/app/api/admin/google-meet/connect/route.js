import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { connectUrl } from '@/lib/services/google-meet.service'
import { STATE_COOKIE, adminPage, callbackUrl } from '../urls'

export const dynamic = 'force-dynamic'

/** Send the super admin to Google to allow MEDLI to create Meet links. */
export async function GET(request) {
  const user = await verifyAuth(request).catch(() => null)
  if (user?.role !== 'super_admin') return NextResponse.redirect(adminPage(request))

  try {
    // Ties Google's answer to this browser, so nobody can slip in their own account.
    const state = randomBytes(24).toString('base64url')
    const response = NextResponse.redirect(connectUrl({ redirectUri: callbackUrl(request), state }))
    response.cookies.set(STATE_COOKIE, state, {
      httpOnly: true,
      secure:   process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge:   10 * 60,
      path:     '/api/admin/google-meet',
    })
    return response
  } catch (error) {
    return NextResponse.redirect(adminPage(request, { error: error?.message || 'Could not start' }))
  }
}
