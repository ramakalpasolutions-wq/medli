import { apiError } from '@/lib/utils/apiError'
import { NextResponse } from 'next/server'
import { extractToken } from '@/lib/middleware/auth.middleware'
import { verifyAccessToken, verifyRefreshToken } from '@/lib/utils/jwt'
import { endSession } from '@/lib/utils/session'

function read(verify, token) {
  try { return token ? verify(token) : null } catch { return null }
}

export async function POST(request) {
  try {
    const body = await request.json().catch(() => null)
    const token =
      read(verifyAccessToken, extractToken(request)) ||
      read(verifyRefreshToken, request.cookies.get('refreshToken')?.value) ||
      read(verifyRefreshToken, body?.refreshToken)
    await endSession(token)

    const response = NextResponse.json({
      success: true,
      message: 'Logged out successfully',
    })

    // Clear both cookies
    response.cookies.set('accessToken', '', {
      httpOnly: true,
      secure:   process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge:   0,
      path:     '/',
    })
    response.cookies.set('refreshToken', '', {
      httpOnly: true,
      secure:   process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge:   0,
      path:     '/',
    })

    return response

  } catch (error) {
    console.error('[POST /api/auth/logout]', error)
    return apiError(error, 'Logout failed')
  }
}