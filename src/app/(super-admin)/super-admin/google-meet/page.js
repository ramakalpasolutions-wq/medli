'use client'

import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import useSWR from 'swr'
import AdminHeader from '@/components/admin/AdminHeader'

const fetcher = async (url) => {
  const json = await fetch(url, { credentials: 'include' }).then((r) => r.json())
  if (!json.success) throw new Error(json.error || 'Could not load')
  return json.data
}

const card = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 20, marginBottom: 16, maxWidth: 720 }
const text = { fontSize: 14, lineHeight: 1.65, color: '#475569', margin: '0 0 12px' }
const button = (bg, color = '#fff') => ({
  display: 'inline-block', padding: '11px 18px', borderRadius: 12, border: bg === '#fff' ? '1.5px solid #e2e8f0' : 0,
  background: bg, color, fontWeight: 700, fontSize: 14, cursor: 'pointer', textDecoration: 'none',
})

function Message({ good, children }) {
  return (
    <p role={good ? 'status' : 'alert'} style={{ ...text, padding: 12, borderRadius: 12, background: good ? '#ecfdf5' : '#fef2f2', color: good ? '#065f46' : '#991b1b', overflowWrap: 'anywhere' }}>
      {children}
    </p>
  )
}

function GoogleMeet() {
  const query = useSearchParams()
  const { data, error, isLoading, mutate } = useSWR('/api/admin/google-meet', fetcher)
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState(null)

  const run = async (method) => {
    setBusy(method)
    setResult(null)
    try {
      const json = await fetch('/api/admin/google-meet', { method, credentials: 'include' }).then((r) => r.json())
      if (!json.success) throw new Error(json.error)
      setResult(method === 'POST' ? { good: true, ...json.data } : null)
      await mutate()
      // The missing links are made in the background; look again once they should be there.
      if (json.data?.creating) setTimeout(() => mutate(), 2000 + json.data.creating * 1000)
    } catch (e) {
      setResult({ good: false, message: e.message || 'Something went wrong' })
    } finally {
      setBusy('')
    }
  }

  if (isLoading) return <p style={text}>Loading...</p>
  if (error) return <Message>{error.message}</Message>

  return (
    <>
      {query.get('error') && <Message>{query.get('error')}</Message>}
      {query.get('connected') && data.ready && !result && <Message good>Google is connected. Press “Test Google Meet” to make sure it works.</Message>}

      <section style={card}>
        <h2 style={{ fontSize: 17, fontWeight: 800, margin: '0 0 8px', color: data.ready ? '#047857' : '#b91c1c' }}>
          {data.ready ? 'Connected' : 'Not connected'}
        </h2>
        <p style={text}>
          {data.ready
            ? `Video links are created with ${data.account || 'your Google account'} as soon as a visit is paid. Anyone with the link can join.`
            : data.problem}
        </p>
        {data.waiting > 0 && !result?.creating && (
          <Message>{data.waiting} upcoming video {data.waiting === 1 ? 'visit has' : 'visits have'} no link yet. Press “Test Google Meet” to create {data.waiting === 1 ? 'it' : 'them'}.</Message>
        )}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {data.ready && (
            <button type="button" disabled={!!busy} onClick={() => run('POST')} style={button('#4f46e5')}>
              {busy === 'POST' ? 'Creating a link…' : 'Test Google Meet'}
            </button>
          )}
          {data.hasClient && (
            // A plain link, not <Link>: this leaves the site for Google.
            <a href="/api/admin/google-meet/connect" style={button(data.ready ? '#fff' : '#4f46e5', data.ready ? '#334155' : '#fff')}>
              {data.method === 'account' ? 'Connect again' : 'Connect Google'}
            </a>
          )}
          {data.method === 'account' && (
            <button type="button" disabled={!!busy} onClick={() => window.confirm('Disconnect Google? New video visits will have no link.') && run('DELETE')} style={button('#fff', '#b91c1c')}>
              Disconnect
            </button>
          )}
        </div>
        {result && (
          <div style={{ marginTop: 14 }}>
            {result.good ? (
              <Message good>
                It works. Test link: <a href={result.meetLink} target="_blank" rel="noopener noreferrer" style={{ color: '#047857', fontWeight: 700 }}>{result.meetLink}</a>
                {!result.open && ' — but people may have to ask to join. Check the Google account’s Meet settings.'}
                {result.creating > 0 && ` Also creating ${result.creating} missing link${result.creating === 1 ? '' : 's'}.`}
              </Message>
            ) : <Message>{result.message}</Message>}
          </div>
        )}
      </section>

      {!data.hasClient && data.method !== 'workspace' && (
        <section style={card}>
          <h2 style={{ fontSize: 16, fontWeight: 800, margin: '0 0 8px', color: '#0f172a' }}>One-time setup</h2>
          <ol style={{ ...text, paddingLeft: 20, listStyle: 'decimal' }}>
            <li>Open <strong>console.cloud.google.com</strong>, choose your project, and switch on the <strong>Google Meet REST API</strong>.</li>
            <li>Under <strong>Google Auth Platform</strong>, set up the consent screen and publish it (<strong>In production</strong>). In “Testing”, Google ends the access after 7 days.</li>
            <li>Create an OAuth client of type <strong>Web application</strong> with this redirect address:<br /><code style={{ overflowWrap: 'anywhere', color: '#312e81' }}>{data.callbackUrl}</code></li>
            <li>Add its two values to the server as <code>GOOGLE_OAUTH_CLIENT_ID</code> and <code>GOOGLE_OAUTH_CLIENT_SECRET</code>, and deploy again.</li>
            <li>Come back here and press <strong>Connect Google</strong>.</li>
          </ol>
        </section>
      )}
    </>
  )
}

export default function GoogleMeetPage() {
  return (
    <div>
      <AdminHeader title="Google Meet" subtitle="Video links for online visits" breadcrumbs={[{ label: 'Dashboard', href: '/super-admin/dashboard' }, { label: 'Google Meet' }]} />
      <Suspense fallback={<p style={text}>Loading...</p>}>
        <GoogleMeet />
      </Suspense>
    </div>
  )
}
