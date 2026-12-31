// C:\Users\ASUS\medli2\src\app\api\auth\me\route.js
// ✅ FIXED: Even if the user has a valid token, if their linked entity
//           (hospital / lab / doctor) was disabled AFTER login, return 403.
//           This kills old sessions immediately on the next /me call.

import { apiError } from '@/lib/utils/apiError'
import { NextResponse } from 'next/server'
import { withAuth }     from '@/lib/middleware/auth.middleware'
import { prisma }       from '@/lib/prisma'

export async function GET(request) {
  return withAuth(request, async (req, decoded) => {
    try {
      const user = await prisma.user.findUnique({
        where:  { id: decoded.userId },
        select: {
          id:            true,
          name:          true,
          phone:         true,
          email:         true,
          role:          true,
          isVerified:    true,
          isBlocked:     true,
          avatar:        true,
          bankAccount:   true,
          wallet:        true,
          familyMembers: true,
          createdAt:     true,
          updatedAt:     true,
        },
      })

      if (!user) {
        return NextResponse.json(
          { success: false, error: 'User not found' },
          { status: 404 }
        )
      }

      if (user.isBlocked) {
        return NextResponse.json(
          { success: false, error: 'Account is blocked' },
          { status: 403 }
        )
      }

      // Blocked accounts and disabled hospitals / labs / doctors never get
      // here: withAuth already refused them.

      return NextResponse.json({ success: true, data: user })

    } catch (error) {
      console.error('[GET /api/auth/me]', error)
      return apiError(error, 'Something went wrong. Please try again.')
    }
  })
}