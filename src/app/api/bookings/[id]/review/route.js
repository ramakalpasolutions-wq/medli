import { apiError, HttpError } from '@/lib/utils/apiError'
import { prisma } from '@/lib/prisma'
import { cache } from '@/lib/cache'
import { withLock } from '@/lib/lock'
import { verifyAuth } from '@/lib/middleware/auth.middleware'
import { successResponse, errorResponse, handleOptions } from '@/lib/utils/apiResponse'

export function OPTIONS() {
  return handleOptions()
}

async function addRating(model, id, rating) {
  if (!id) return
  await withLock(`rating:${model}:${id}`, async () => {
    const row = await prisma[model].findUnique({ where: { id }, select: { rating: true } })
    if (!row) return
    const count = row.rating?.count || 0
    const average = ((row.rating?.average || 0) * count + rating) / (count + 1)
    await prisma[model].update({
      where: { id },
      data:  { rating: { average: Math.round(average * 100) / 100, count: count + 1 } },
    })
  })
}

/** POST { rating: 1-5, comment? } — the patient rates a completed visit, once. */
export async function POST(request, { params }) {
  try {
    const user = await verifyAuth(request)
    if (!user) return errorResponse('Authentication required', 'AUTH_ERROR', 401)
    const { id } = await params
    const body = await request.json()

    const rating = Number(body?.rating)
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return errorResponse('Choose 1 to 5 stars', 'VALIDATION_ERROR', 400)
    }
    const comment = typeof body?.comment === 'string' ? body.comment.trim().slice(0, 1000) || null : null

    const booking = await withLock(`booking:${id}`, async () => {
      const found = await prisma.booking.findUnique({ where: { id } })
      if (!found || found.userId !== user.id) throw new HttpError(404, 'Booking not found', 'NOT_FOUND')
      if (found.status !== 'completed') throw new HttpError(400, 'You can rate a visit once it is completed', 'INVALID_STATUS')
      if (found.review) throw new HttpError(409, 'You have already rated this visit', 'ALREADY_RATED')
      return prisma.booking.update({
        where: { id },
        data:  { review: { rating, comment, createdAt: new Date() } },
      })
    })

    if (booking.type === 'lab') {
      await addRating('lab', booking.labId, rating)
    } else {
      await addRating('doctor', booking.doctorId, rating)
      await addRating('hospital', booking.hospitalId, rating)
    }
    await Promise.all([cache.flush('hospitals:*'), cache.flush('labs:*'), cache.flush('nearby:*')]).catch(() => {})

    return successResponse(booking.review, 'Thank you for your rating', 201)
  } catch (error) {
    console.error('[POST /api/bookings/[id]/review]', error?.message)
    return apiError(error, 'Could not save your rating')
  }
}
