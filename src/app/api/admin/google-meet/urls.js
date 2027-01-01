// Google sends the super admin back to the site they started from. The exact
// address must also be listed in the Google Cloud OAuth client.

function origin(request) {
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host')
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host || '')
  return `${local ? 'http' : 'https'}://${host}`
}

export const callbackUrl = (request) => `${origin(request)}/api/admin/google-meet/callback`

export const adminPage = (request, result = {}) =>
  `${origin(request)}/super-admin/google-meet${Object.keys(result).length ? `?${new URLSearchParams(result)}` : ''}`

export const STATE_COOKIE = 'medli_google_state'
