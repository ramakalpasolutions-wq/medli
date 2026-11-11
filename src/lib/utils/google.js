import { google } from 'googleapis'

const SCOPES = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.events',
]

/**
 * Google Calendar config.
 *
 * GOOGLE_CALENDAR_SERVICE_ACCOUNT  full service-account JSON key (must have
 *                                  client_email and private_key)
 * GOOGLE_CALENDAR_IMPERSONATE      a Google Workspace user (e.g.
 *                                  consult@yourdomain.com) the service account
 *                                  acts as, via domain-wide delegation.
 *
 * Without impersonation a service account can't invite attendees and
 * usually can't create Meet links, so set both in production.
 */
export function getGoogleCalendarConfig() {
  let serviceAccount
  try {
    const raw = process.env.GOOGLE_CALENDAR_SERVICE_ACCOUNT || '{}'
    serviceAccount = typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch (err) {
    throw new Error('Invalid GOOGLE_CALENDAR_SERVICE_ACCOUNT JSON: ' + err.message)
  }

  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    throw new Error(
      'GOOGLE_CALENDAR_SERVICE_ACCOUNT is incomplete: it needs client_email and private_key ' +
        '(paste the full JSON key file from Google Cloud)'
    )
  }

  const subject = (process.env.GOOGLE_CALENDAR_IMPERSONATE || '').trim() || null

  return { serviceAccount, subject }
}

export function getCalendarClient() {
  const { serviceAccount, subject } = getGoogleCalendarConfig()

  const auth = new google.auth.JWT({
    email:   serviceAccount.client_email,
    // Keys pasted into env vars often carry literal "\n".
    key:     String(serviceAccount.private_key).replace(/\\n/g, '\n'),
    scopes:  SCOPES,
    subject: subject || undefined,
  })

  return google.calendar({ version: 'v3', auth })
}

export function isCalendarImpersonating() {
  return Boolean((process.env.GOOGLE_CALENDAR_IMPERSONATE || '').trim())
}
