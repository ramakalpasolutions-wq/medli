'use client'

import { useState } from 'react'
import Link from 'next/link'
import Navbar from '@/components/public/Navbar'
import Footer from '@/components/public/Footer'
import { useAuth } from '@/hooks/useAuth'
import { useContact } from '@/hooks/useContact'

const text = { fontSize: 14, lineHeight: 1.7, color: '#475569', margin: '0 0 12px' }
const heading = { fontSize: 16, fontWeight: 700, color: '#0f172a', margin: '24px 0 8px' }

export default function DeleteAccountPage() {
  const { user, loading, logout } = useAuth()
  const contact = useContact()
  const [word, setWord] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const remove = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await fetch(`/api/users/${user.id}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: word.trim() }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Could not delete the account')
      setDone(true)
      await logout()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc' }}>
      <Navbar />
      <div style={{ maxWidth: 640, margin: '0 auto', padding: '40px 16px 72px' }}>
        <h1 style={{ fontSize: 26, fontWeight: 800, color: '#0f172a', margin: '0 0 12px' }}>Delete your MEDLI account</h1>

        {done ? (
          <p role="status" style={{ ...text, color: '#047857', fontWeight: 600 }}>Your account has been deleted.</p>
        ) : (
          <>
            <p style={text}>This works for the MEDLI website and the MEDLI app: they use the same account.</p>
            <h2 style={heading}>What is deleted</h2>
            <p style={text}>Your name, phone number, email, password, photo, family members, saved bank account and devices.</p>
            <h2 style={heading}>What is kept</h2>
            <p style={text}>
              Past bookings, lab reports, payments and invoices. Hospitals and labs need them as medical records, and
              tax law requires the invoices.
            </p>

            {loading ? null : !user ? (
              <p style={text}>
                <Link href="/auth/login?redirect=/delete-account" style={{ color: '#4f46e5', fontWeight: 700 }}>Log in</Link>
                {' '}to delete your account. If you can’t log in, write to {contact.email}.
              </p>
            ) : user.role !== 'user' ? (
              <p style={text}>Staff accounts are managed by MEDLI. Write to {contact.email} to close yours.</p>
            ) : (
              <form onSubmit={remove} style={{ marginTop: 24, padding: 20, background: '#fff', borderRadius: 16, border: '1px solid #fecaca' }}>
                <label htmlFor="confirm" style={{ ...text, display: 'block', color: '#0f172a', fontWeight: 600 }}>
                  This can’t be undone. Type DELETE to confirm.
                </label>
                <input
                  id="confirm"
                  value={word}
                  onChange={(e) => setWord(e.target.value)}
                  autoComplete="off"
                  style={{ width: '100%', boxSizing: 'border-box', padding: 12, borderRadius: 12, border: '1.5px solid #e2e8f0', fontSize: 16 }}
                />
                <button
                  type="submit"
                  disabled={busy || word.trim() !== 'DELETE'}
                  style={{ marginTop: 12, padding: '12px 20px', borderRadius: 12, border: 0, background: '#b91c1c', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: busy || word.trim() !== 'DELETE' ? 0.5 : 1 }}
                >
                  {busy ? 'Deleting…' : 'Delete my account'}
                </button>
                {error && <p role="alert" style={{ ...text, color: '#b91c1c', margin: '12px 0 0' }}>{error}</p>}
              </form>
            )}
          </>
        )}
      </div>
      <Footer />
    </div>
  )
}
