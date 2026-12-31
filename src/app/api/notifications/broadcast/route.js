import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import { smsQueue, emailQueue, pushQueue } from '@/lib/queues/setup'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() { return handleOptions() }

export async function POST(request) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    checkRole(user, 'super_admin')

    const body = await request.json()
    const { title, message, channels, targetRole, topic } = body

    if (!title || !message) {
      return errorResponse('title and message required', 'VALIDATION_ERROR', 400)
    }

    const jobs = []
    let recipients = 0

    if (channels?.includes('push')) {
      if (topic) {
        await pushQueue.add('broadcast_topic', { topic, title, body: message })
        recipients += 1
        jobs.push({ channel: 'push', type: 'topic', topic })
      } else {
        // Get all user device tokens
        const users = await prisma.user.findMany({
          where: { isBlocked: false, ...(targetRole ? { role: targetRole } : {}) },
          select: { id: true, devices: true },
        })
        const tokens = [...new Set(users.flatMap((u) => (u.devices || []).map((d) => d.token)))].filter(Boolean)
        recipients += tokens.length
        if (tokens.length > 0) {
          await pushQueue.add('broadcast_tokens', { tokens, title, body: message })
          jobs.push({ channel: 'push', type: 'tokens', count: tokens.length })
        }
      }
    }

    if (channels?.includes('email')) {
      const users = await prisma.user.findMany({
        where: {
          email: { not: null },
          ...(targetRole ? { role: targetRole } : {}),
        },
        select: { email: true },
        take: 1000,
      })

      for (const u of users) {
        await emailQueue.add('broadcast', {
          to: u.email,
          subject: title,
          html: `<p>${message}</p>`,
        })
      }
      recipients += users.length
      if (users.length) jobs.push({ channel: 'email', count: users.length })
    }

    // Never claim something was sent when nobody can receive it.
    return successResponse(
      { jobs, recipients },
      recipients
        ? 'Broadcast queued'
        : 'Nobody could be reached: no phone in this group has notifications turned on yet.'
    )
  } catch (err) {
    console.error('[Broadcast]', err.message)
    return apiError(err, 'Failed to broadcast')
  }
}