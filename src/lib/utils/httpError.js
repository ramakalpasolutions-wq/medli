// src/lib/utils/httpError.js
//
// throw new HttpError(409, 'Already paid') from any service or route;
// apiError() turns it into that HTTP answer.

export class HttpError extends Error {
  constructor(status, message, code = '') {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}
