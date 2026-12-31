import { apiError } from '@/lib/utils/apiError'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { checkRole } from '@/lib/middleware/rbac.middleware'
import {
  getSmsQueue,
  getEmailQueue,
  getPushQueue,
  getMeetQueue,
  getSettlementQueue,
  getRefundQueue,
} from '@/lib/queues/setup'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

export async function GET(request) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    checkRole(user, 'super_admin')

    // Use getter functions — not the proxy objects — to get real Queue instances
    const queueMap = [
      { name: 'sms',        instance: getSmsQueue()        },
      { name: 'email',      instance: getEmailQueue()      },
      { name: 'push',       instance: getPushQueue()       },
      { name: 'meet',       instance: getMeetQueue()       },
      { name: 'settlement', instance: getSettlementQueue() },
      { name: 'refund',     instance: getRefundQueue()     },
    ]

    const stats = await Promise.all(
      queueMap.map(async ({ name, instance }) => {
        try {
          const [waiting, active, completed, failed, delayed, workers] = await Promise.all([
            instance.getWaitingCount(),
            instance.getActiveCount(),
            instance.getCompletedCount(),
            instance.getFailedCount(),
            instance.getDelayedCount(),
            // How many worker programs are listening. null = can't tell.
            instance.getWorkersCount().catch(() => null),
          ])
          return { name, waiting, active, completed, failed, delayed, workers }
        } catch {
          return { name, waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0, error: true }
        }
      })
    )

    return successResponse(stats)
  } catch (err) {
    console.error('[Queues]', err.message)
    return apiError(err, 'Failed to fetch queue stats')
  }
}