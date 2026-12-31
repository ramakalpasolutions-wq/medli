import { apiError } from '@/lib/utils/apiError'
import { NextResponse }                              from 'next/server'
import { verifyRefreshToken, generateAccessToken,
         generateRefreshToken }                      from '@/lib/utils/jwt'
import { loadActiveUser }                            from '@/lib/utils/session'

// NOTE: refreshToken is NOT stored in DB (no field on User model).
// We use stateless JWT verification only.
export async function POST(request) {
  try {
    const cookieToken = request.cookies.get('refreshToken')?.value
    const bodyToken   = await request.json()
                          .then((b) => b?.refreshToken)
                          .catch(() => null)

    const token = cookieToken || bodyToken

    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Refresh token required' },
        { status: 401 }
      )
    }

    let decoded
    try {
      decoded = verifyRefreshToken(token)
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid or expired refresh token' },
        { status: 401 }
      )
    }

    // Blocked accounts and disabled hospitals / labs cannot renew a session.
    const session = await loadActiveUser(decoded.userId)
    if (!session.ok) {
      return NextResponse.json(
        { success: false, error: session.error, code: session.code },
        { status: session.status }
      )
    }

    // Generate new tokens from the current account, not from the old token
    const payload = {
      userId: session.user.id,
      role:   session.user.role,
      phone:  session.user.phone,
      email:  session.user.email,
    }

    const newAccessToken  = generateAccessToken(payload)
    const newRefreshToken = generateRefreshToken(payload)

    const response = NextResponse.json({
      success:      true,
      // The website and the app both read `data`; the top-level copies stay
      // for older clients.
      data:         { accessToken: newAccessToken, refreshToken: newRefreshToken },
      accessToken:  newAccessToken,
      refreshToken: newRefreshToken,
    })

    response.cookies.set('accessToken', newAccessToken, {
      httpOnly: true,
      secure:   process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge:   15 * 60,
      path:     '/',
    })
    response.cookies.set('refreshToken', newRefreshToken, {
      httpOnly: true,
      secure:   process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge:   30 * 24 * 60 * 60,
      path:     '/',
    })

    return response

  } catch (error) {
    console.error('[POST /api/auth/refresh-token]', error)
    return apiError(error, 'Something went wrong. Please try again.')
  }
}