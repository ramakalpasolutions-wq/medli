// C:\Users\ASUS\medli2\src\app\api\auth\login\route.js

import { apiError } from '@/lib/utils/apiError'
import { guessesUsedUp, countWrongGuess, clearGuesses, TOO_MANY_GUESSES } from '@/lib/utils/guessLimit'
import { NextResponse }                              from 'next/server'
import { prisma }                                    from '@/lib/prisma'
import { comparePassword }                           from '@/lib/utils/encryption'
import { generateAccessToken, generateRefreshToken, newSessionId } from '@/lib/utils/jwt'
import { withRateLimit }                             from '@/lib/middleware/rateLimit.middleware'
import { createAuditLog }                            from '@/lib/middleware/audit.middleware'

export async function POST(request) {
  return withRateLimit(request, 'auth', async () => {
    try {
      const body = await request.json()
      const { phone, email, password, otp } = body

      // ── Validate ────────────────────────────────────────────────────
      if (!phone && !email) {
        return NextResponse.json(
          { success: false, error: 'Phone or email is required' },
          { status: 400 }
        )
      }
      if (!password && !otp) {
        return NextResponse.json(
          { success: false, error: 'Password or OTP is required' },
          { status: 400 }
        )
      }

      // ── Find user ───────────────────────────────────────────────────
      const whereClause = []
      if (phone) whereClause.push({ phone: String(phone).trim() })
      if (email) whereClause.push({ email: email.toLowerCase().trim() })

      const user = await prisma.user.findFirst({
        where:  { OR: whereClause },
        select: {
          id:           true,
          name:         true,
          phone:        true,
          email:        true,
          role:         true,
          passwordHash: true,
          isVerified:   true,
          isBlocked:    true,
          avatar:       true,
          devices:      true,
        },
      })

      if (!user) {
        return NextResponse.json(
          { success: false, error: 'Invalid credentials' },
          { status: 401 }
        )
      }

      if (user.isBlocked) {
        return NextResponse.json(
          { success: false, error: 'Account blocked. Contact support.' },
          { status: 403 }
        )
      }

      const kind = otp ? 'otp' : 'password'
      const account = otp ? user.phone : user.id
      if (await guessesUsedUp(kind, account)) {
        return NextResponse.json({ success: false, error: TOO_MANY_GUESSES, code: 'TOO_MANY_GUESSES' }, { status: 429 })
      }

      // ── Verify credentials ──────────────────────────────────────────
      if (otp) {
        try {
          const { verifyOtp, isReviewPhone } = await import('@/lib/utils/msg91')
          // The review/demo OTP must never unlock staff or admin accounts.
          const reviewBlocked = isReviewPhone(user.phone) && user.role !== 'user'
          const valid = !reviewBlocked && await verifyOtp(user.phone, otp)
          if (!valid) {
            await countWrongGuess(kind, account)
            return NextResponse.json(
              { success: false, error: 'Invalid or expired OTP' },
              { status: 401 }
            )
          }
        } catch (e) {
          console.error('[login] OTP error:', e?.message)
          return apiError(e, 'OTP verification failed')
        }
      } else {
        if (!user.passwordHash) {
          return NextResponse.json(
            { success: false, error: 'No password set. Use OTP login.' },
            { status: 400 }
          )
        }
        const valid = await comparePassword(password, user.passwordHash)
        if (!valid) {
          await countWrongGuess(kind, account)
          return NextResponse.json(
            { success: false, error: 'Invalid credentials' },
            { status: 401 }
          )
        }
      }

      await clearGuesses(kind, account)

      // ── ✅ Entity status check ───────────────────────────────────────
      // Prevent login if the linked hospital / lab / doctor is disabled.
      if (user.role === 'hospital_admin') {
        const hospital = await prisma.hospital.findFirst({
          where:  { adminUserId: user.id },
          select: { isActive: true, isApproved: true, name: true },
        })
        if (!hospital) {
          return NextResponse.json(
            { success: false, error: 'No hospital linked to this account. Contact support.' },
            { status: 403 }
          )
        }
        if (!hospital.isActive) {
          return NextResponse.json(
            { success: false, error: `Hospital "${hospital.name}" has been disabled. Contact support.` },
            { status: 403 }
          )
        }
        if (!hospital.isApproved) {
          return NextResponse.json(
            { success: false, error: `Hospital "${hospital.name}" is pending approval.` },
            { status: 403 }
          )
        }
      }

      if (user.role === 'lab_admin') {
        const lab = await prisma.lab.findFirst({
          where:  { adminUserId: user.id },
          select: { isActive: true, isApproved: true, name: true },
        })
        if (!lab) {
          return NextResponse.json(
            { success: false, error: 'No lab linked to this account. Contact support.' },
            { status: 403 }
          )
        }
        if (!lab.isActive) {
          return NextResponse.json(
            { success: false, error: `Lab "${lab.name}" has been disabled. Contact support.` },
            { status: 403 }
          )
        }
        if (!lab.isApproved) {
          return NextResponse.json(
            { success: false, error: `Lab "${lab.name}" is pending approval.` },
            { status: 403 }
          )
        }
      }

      if (user.role === 'doctor') {
        const doctor = await prisma.doctor.findFirst({
          where:  { userId: user.id },
          select: { id: true, isActive: true, isVerified: true, name: true },
        })
        if (!doctor) {
          return NextResponse.json(
            { success: false, error: 'No doctor profile linked to this account. Contact support.' },
            { status: 403 }
          )
        }
        if (!doctor.isActive) {
          return NextResponse.json(
            { success: false, error: `Doctor profile for "${doctor.name}" has been disabled. Contact support.` },
            { status: 403 }
          )
        }
        // ✅ Auto-verify doctor if not already verified
        if (!doctor.isVerified) {
          await prisma.doctor.update({
            where: { id: doctor.id },
            data:  { isVerified: true },
          })
        }
      }
      // ── End entity status check ─────────────────────────────────────

      // ── Generate tokens ─────────────────────────────────────────────
      const payload = {
        userId: user.id,
        role:   user.role,
        phone:  user.phone,
        email:  user.email,
        sid:    newSessionId(),
      }

      const accessToken  = generateAccessToken(payload)
      const refreshToken = generateRefreshToken(payload)

      // ── Mark user verified ──────────────────────────────────────────
      if (!user.isVerified) {
        await prisma.user.update({
          where: { id: user.id },
          data:  { isVerified: true },
        })
      }

      // ── Audit log ───────────────────────────────────────────────────
      createAuditLog({
        actorId:    user.id,
        actorRole:  user.role,
        action:     'LOGIN',
        targetType: 'USER',
        targetId:   user.id,
        ipAddress:  request.headers.get('x-forwarded-for') ||
                    request.headers.get('x-real-ip') || 'unknown',
        details: {
          method:    otp ? 'otp' : 'password',
          userAgent: request.headers.get('user-agent') || '',
        },
      }).catch((e) => console.warn('[login] audit skipped:', e?.message))

      // ── Response ────────────────────────────────────────────────────
      const response = NextResponse.json({
        success: true,
        message: 'Login successful',
        data: {
          user: {
            id:         user.id,
            name:       user.name,
            phone:      user.phone,
            email:      user.email,
            role:       user.role,
            isVerified: user.isVerified,
            avatar:     user.avatar,
          },
          accessToken,
          refreshToken,
        },
      })

      response.cookies.set('accessToken', accessToken, {
        httpOnly: true,
        secure:   process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge:   15 * 60,
        path:     '/',
      })
      response.cookies.set('refreshToken', refreshToken, {
        httpOnly: true,
        secure:   process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge:   30 * 24 * 60 * 60,
        path:     '/',
      })

      return response

    } catch (error) {
      console.error('[POST /api/auth/login]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}