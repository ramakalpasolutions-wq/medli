// src/lib/services/google-meet.service.js
//
// Creates Google Meet rooms that anyone with the link can enter, so a doctor
// and a patient never wait for a host to let them in.
//
// Google access comes from one of:
//   1. Super Admin → Google Meet → Connect Google (any Google account). Needs
//      GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET.
//   2. A Workspace service account: GOOGLE_CALENDAR_SERVICE_ACCOUNT (full JSON
//      key) + GOOGLE_CALENDAR_IMPERSONATE, with domain-wide delegation.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { prisma } from '../prisma.js'

const SETTING = 'google_meet'
const SCOPE = 'https://www.googleapis.com/auth/meetings.space.created'
const TIMEOUT_MS = 12_000

// Tests point this at a pretend Google. Ignored in production.
const fake = () => (process.env.NODE_ENV === 'production' ? '' : process.env.GOOGLE_TEST_BASE || '')
const urls = () => ({
  auth:   'https://accounts.google.com/o/oauth2/v2/auth',
  token:  `${fake() || 'https://oauth2.googleapis.com'}/token`,
  revoke: `${fake() || 'https://oauth2.googleapis.com'}/revoke`,
  spaces: `${fake() || 'https://meet.googleapis.com'}/v2/spaces`,
})

const env = (name) => (process.env[name] || '').trim()
const client = () => ({ id: env('GOOGLE_OAUTH_CLIENT_ID'), secret: env('GOOGLE_OAUTH_CLIENT_SECRET') })

/** A reason a super admin can act on. */
export class MeetSetupError extends Error {
  constructor(message) {
    super(message)
    this.name = 'MeetSetupError'
  }
}

// The saved access is sealed with the server's ENCRYPTION_KEY, so a copy of the
// database alone can't be used to act as the Google account.
function sealKey() {
  const key = env('ENCRYPTION_KEY')
  if (!key) throw new MeetSetupError('ENCRYPTION_KEY is missing on the server.')
  return createHash('sha256').update(`google-meet:${key}`).digest()
}

function seal(text) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', sealKey(), iv)
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url')).join('.')
}

function open(sealed) {
  try {
    const [iv, tag, data] = String(sealed).split('.').map((part) => Buffer.from(part, 'base64url'))
    const decipher = createDecipheriv('aes-256-gcm', sealKey(), iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
  } catch (error) {
    if (error instanceof MeetSetupError) throw error
    throw new MeetSetupError('The saved Google access can no longer be read. Please connect again.')
  }
}

async function google(url, options) {
  let response
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch {
    throw new Error('Google did not answer. It will be tried again.')
  }
  const body = await response.json().catch(() => ({}))
  return { ok: response.ok, status: response.status, body }
}

const form = (fields) => ({
  method:  'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body:    new URLSearchParams(fields).toString(),
})

// ─── Connecting an account ───────────────────────────────────────────────

const readConnection = async () =>
  (await prisma.platformSetting.findUnique({ where: { key: SETTING } }))?.value || null

export function connectUrl({ redirectUri, state }) {
  const { id, secret } = client()
  if (!id || !secret) {
    throw new MeetSetupError('Add GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET on the server first.')
  }
  return `${urls().auth}?${new URLSearchParams({
    client_id:     id,
    redirect_uri:  redirectUri,
    response_type: 'code',
    scope:         `openid email ${SCOPE}`,
    access_type:   'offline',
    prompt:        'consent', // always returns a refresh token
    state,
  })}`
}

/** Finish "Connect Google": swap the one-time code for lasting access. */
export async function saveConnection({ code, redirectUri }) {
  const { id, secret } = client()
  const { ok, body } = await google(
    urls().token,
    form({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: id, client_secret: secret })
  )
  if (!ok) throw new MeetSetupError(`Google refused the connection (${body.error || 'unknown reason'}). Please try again.`)
  if (!String(body.scope || '').split(' ').includes(SCOPE)) {
    throw new MeetSetupError('Permission to create Meet links was not given. Connect again and tick that box.')
  }
  if (!body.refresh_token) throw new MeetSetupError('Google did not give lasting access. Please connect again.')

  let account = null
  try {
    account = JSON.parse(Buffer.from(body.id_token.split('.')[1], 'base64url').toString()).email || null
  } catch { /* only shown on the page */ }

  const value = { refreshToken: seal(body.refresh_token), account, connectedAt: new Date().toISOString() }
  await prisma.platformSetting.upsert({
    where:  { key: SETTING },
    create: { key: SETTING, value },
    update: { value },
  })
  return { account }
}

export async function removeConnection() {
  const saved = await readConnection()
  await prisma.platformSetting.deleteMany({ where: { key: SETTING } })
  if (saved?.refreshToken) {
    try {
      await google(urls().revoke, form({ token: open(saved.refreshToken) }))
    } catch { /* it is forgotten here either way */ }
  }
}

// ─── Access ──────────────────────────────────────────────────────────────

function readServiceAccount() {
  try {
    const key = JSON.parse(env('GOOGLE_CALENDAR_SERVICE_ACCOUNT') || '{}')
    return key.client_email && key.private_key ? key : null
  } catch {
    return null
  }
}

/** What is set up, without touching Google: { ready, method, account, problem }. */
export async function meetStatus() {
  const saved = await readConnection()
  if (saved?.refreshToken) {
    const { id, secret } = client()
    return id && secret
      ? { ready: true, method: 'account', account: saved.account || null, problem: null }
      : { ready: false, method: 'account', account: saved.account || null, problem: 'GOOGLE_OAUTH_CLIENT_ID or GOOGLE_OAUTH_CLIENT_SECRET is missing on the server.' }
  }
  const key = readServiceAccount()
  const actAs = env('GOOGLE_CALENDAR_IMPERSONATE')
  if (key && actAs) return { ready: true, method: 'workspace', account: actAs, problem: null }
  return { ready: false, method: null, account: null, problem: 'Google Meet is not connected, so video visits have no link.' }
}

async function accessToken() {
  const saved = await readConnection()
  const { id, secret } = client()

  if (saved?.refreshToken && id && secret) {
    const { ok, body } = await google(
      urls().token,
      form({ grant_type: 'refresh_token', refresh_token: open(saved.refreshToken), client_id: id, client_secret: secret })
    )
    if (ok && body.access_token) return body.access_token
    if (body.error === 'invalid_grant') {
      throw new MeetSetupError('Google access has ended. Open Super Admin → Google Meet and connect again.')
    }
    throw new MeetSetupError(`Google did not accept the sign-in details (${body.error || 'unknown reason'}).`)
  }

  const key = readServiceAccount()
  const actAs = env('GOOGLE_CALENDAR_IMPERSONATE')
  if (key && actAs) {
    const { google: lib } = await import('googleapis')
    const jwt = new lib.auth.JWT({
      email:   key.client_email,
      key:     String(key.private_key).replace(/\\n/g, '\n'),
      scopes:  [SCOPE],
      subject: actAs,
    })
    try {
      return (await jwt.authorize()).access_token
    } catch (error) {
      throw new MeetSetupError(`The Google Workspace key was not accepted: ${error?.message || 'unknown reason'}`)
    }
  }

  throw new MeetSetupError((await meetStatus()).problem)
}

// ─── Rooms ───────────────────────────────────────────────────────────────

const OPEN = { accessType: 'OPEN', entryPointAccess: 'ALL' }

/** A new room: { meetLink, open }. `open` = nobody has to ask to join. */
export async function createMeetRoom() {
  const headers = { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' }

  const made = await google(urls().spaces, { method: 'POST', headers, body: JSON.stringify({ config: OPEN }) })
  if (!made.ok || !made.body.meetingUri) {
    const reason = made.body?.error?.message || `error ${made.status}`
    if (/has not been used|is disabled|SERVICE_DISABLED/i.test(reason)) {
      throw new MeetSetupError('The Google Meet REST API is switched off in your Google Cloud project. Switch it on, then try again.')
    }
    if ([400, 401, 403].includes(made.status)) throw new MeetSetupError(`Google refused to create the link: ${reason}`)
    throw new Error(`Google could not create the link: ${reason}`)
  }

  let isOpen = made.body.config?.accessType === 'OPEN'
  if (!isOpen && made.body.name) {
    const url = `${urls().spaces.replace(/\/spaces$/, '')}/${made.body.name}?updateMask=config.accessType`
    const changed = await google(url, { method: 'PATCH', headers, body: JSON.stringify({ config: { accessType: 'OPEN' } }) })
      .catch(() => null)
    isOpen = changed?.body?.config?.accessType === 'OPEN'
  }
  if (!isOpen) console.warn('[Meet] The room is not open to everyone with the link; guests may have to ask to join.')

  return { meetLink: made.body.meetingUri, open: isOpen }
}

/** Upcoming paid video visits that still have no link. */
export const visitsWithoutLink = () =>
  prisma.booking.findMany({
    where: {
      type:          'online',
      status:        'confirmed',
      paymentStatus: 'paid',
      startTime:     { gte: new Date() },
      OR: [{ meetLink: null }, { meetLink: { isSet: false } }],
    },
    select:  { id: true, bookingId: true },
    orderBy: { startTime: 'asc' },
    take:    100,
  })
