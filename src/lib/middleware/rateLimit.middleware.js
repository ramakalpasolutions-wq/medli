import { NextResponse } from 'next/server'
import { cache }        from '@/lib/cache'

const isDev = process.env.NODE_ENV === 'development'

// Per internet connection, only to stop floods. Phones on one mobile network share
// a connection, so these must be generous. Guessing is stopped per account in
// guessLimit.js, and code sending is limited per number in msg91.js / emailOtp.js.
const LIMITS = {
  auth:    { max: isDev ? 1000 : 60,  window: 60  },
  otp:     { max: isDev ? 1000 : 120, window: 300 },
  payment: { max: isDev ? 1000 : 20,  window: 60  },
  default: { max: isDev ? 5000 : 100, window: 60  },
}

/**
 * Rate-limit a route handler.
 * Falls back silently if cache is unavailable.
 *
 * @param {Request}  request
 * @param {string}   type     — key into LIMITS
 * @param {Function} handler  — async (request) => Response
 */
export async function withRateLimit(request, type = 'default', handler) {
  // In development mode, automatically bypass to avoid test lockouts
  if (isDev) {
    return handler(request)
  }

  try {
    const limit = LIMITS[type] ?? LIMITS.default

    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'unknown'

    const key     = `ratelimit:${type}:${ip}`
    const current = await cache.incr(key)

    if (current === 1) {
      await cache.expire(key, limit.window)
    }

    if (current > limit.max) {
      return NextResponse.json(
        {
          success: false,
          error:   'Too many requests. Please try again later.',
        },
        {
          status:  429,
          headers: {
            'Retry-After':           String(limit.window),
            'X-RateLimit-Limit':     String(limit.max),
            'X-RateLimit-Remaining': '0',
          },
        }
      )
    }

    // Attach rate limit headers to successful response
    const response = await handler(request)

    if (response instanceof Response) {
      const remaining = Math.max(0, limit.max - current)
      response.headers.set('X-RateLimit-Limit',     String(limit.max))
      response.headers.set('X-RateLimit-Remaining', String(remaining))
    }

    return response
  } catch (error) {
    // Fail open — never block a request because of rate limiter crash
    console.warn('[RateLimit] Error — allowing request:', error?.message)
    return handler(request)
  }
}

export default { withRateLimit }