// src/lib/utils/apiError.js
//
// Turn an exception into the right HTTP answer. Without this, a wrong id,
// broken JSON or a missing login all came back as "500", and some routes
// sent raw database messages to the screen.

import { errorResponse } from './apiResponse'

export { HttpError } from './httpError'

export function apiError(error, fallback = 'Something went wrong. Please try again.') {
  const message = String(error?.message || '')
  const prismaCode = /^P\d{4}$/.test(error?.code || '') ? error.code : ''

  if (error?.name === 'HttpError') {
    return errorResponse(message, error.code || 'REQUEST_ERROR', error.status)
  }
  if (message === 'Authentication required') {
    return errorResponse(message, 'AUTH_ERROR', 401)
  }
  if (message.startsWith('Access denied')) {
    return errorResponse('Access denied', 'FORBIDDEN', 403)
  }
  if (error instanceof SyntaxError) {
    return errorResponse('The request could not be read (invalid JSON).', 'INVALID_JSON', 400)
  }
  if (prismaCode === 'P2023') return errorResponse('Invalid id', 'INVALID_ID', 400)
  if (prismaCode === 'P2025') return errorResponse('Not found', 'NOT_FOUND', 404)
  if (prismaCode === 'P2002') {
    return errorResponse('A record with these details already exists.', 'DUPLICATE', 409)
  }
  if (error?.name === 'PrismaClientValidationError') {
    return errorResponse('One of the values is not valid.', 'VALIDATION_ERROR', 400)
  }
  return errorResponse(fallback, 'SERVER_ERROR', 500)
}
