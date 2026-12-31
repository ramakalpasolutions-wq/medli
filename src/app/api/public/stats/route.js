import { apiError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { successResponse, handleOptions } from '@/lib/utils/apiResponse'

export const dynamic = 'force-dynamic'

export function OPTIONS() {
  return handleOptions()
}

/** Average of every rating on listed hospitals, labs and doctors, weighted by review count. */
function averageRating(rows) {
  let sum = 0
  let count = 0
  for (const { rating } of rows) {
    if (rating?.count > 0 && rating.average > 0) {
      sum += rating.average * rating.count
      count += rating.count
    }
  }
  return count ? Math.round((sum / count) * 10) / 10 : null
}

// Public: the numbers on the home page and in the footer. They count only what
// patients can actually find and book.
export async function GET() {
  try {
    const listed = { isApproved: true, isActive: true }
    const select = { rating: true }

    const [hospitals, labs, doctors, patients] = await Promise.all([
      prisma.hospital.findMany({ where: listed, select }),
      prisma.lab.findMany({ where: listed, select }),
      prisma.doctor.findMany({ where: { isVerified: true, isActive: true }, select }),
      prisma.user.count({ where: { role: 'user', isBlocked: false } }),
    ])

    const response = successResponse({
      hospitals: hospitals.length,
      labs: labs.length,
      doctors: doctors.length,
      patients,
      rating: averageRating([...hospitals, ...labs, ...doctors]),
    })
    // Shown on every public page: recount at most every 5 minutes.
    response.headers.set('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600')
    return response
  } catch (error) {
    console.error('[GET /api/public/stats]', error)
    return apiError(error, 'Unable to load public statistics')
  }
}
