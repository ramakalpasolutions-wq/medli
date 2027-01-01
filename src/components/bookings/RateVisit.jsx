'use client'

import { useState } from 'react'
import { Star } from 'lucide-react'

/** Stars for a completed visit: asks once, then shows what the patient gave. */
export default function RateVisit({ booking, onSaved }) {
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (booking?.status !== 'completed') return null
  const given = booking.review
  const shown = given?.rating ?? rating

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const res = await fetch(`/api/bookings/${booking.id}/review`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating, comment }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Could not save your rating')
      await onSaved?.()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section style={{ background: '#fff', border: '1px solid #f1f5f9', borderRadius: 20, padding: 20 }}>
      <h2 style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700, color: '#0f172a' }}>
        {given ? 'Your rating' : 'How was your visit?'}
      </h2>
      <div role={given ? 'img' : 'group'} aria-label={given ? `${shown} out of 5 stars` : 'Choose 1 to 5 stars'} style={{ display: 'flex', gap: 4 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            disabled={!!given}
            aria-label={`${n} star${n === 1 ? '' : 's'}`}
            aria-pressed={n === shown}
            onClick={() => setRating(n)}
            style={{ border: 0, background: 'none', padding: 6, cursor: given ? 'default' : 'pointer' }}
          >
            <Star size={28} strokeWidth={1.5} color="#f59e0b" fill={n <= shown ? '#f59e0b' : 'none'} />
          </button>
        ))}
      </div>
      {given?.comment && <p style={{ margin: '8px 0 0', fontSize: 13, color: '#475569', whiteSpace: 'pre-wrap' }}>{given.comment}</p>}
      {!given && rating > 0 && (
        <>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={1000}
            rows={3}
            aria-label="Comment (optional)"
            placeholder="Add a comment (optional). The hospital or lab can read it."
            style={{ width: '100%', boxSizing: 'border-box', marginTop: 10, padding: 12, borderRadius: 12, border: '1.5px solid #e2e8f0', fontSize: 13, fontFamily: 'inherit' }}
          />
          <button
            type="button"
            onClick={save}
            disabled={busy}
            style={{ marginTop: 10, padding: '11px 20px', borderRadius: 12, border: 0, background: '#4f46e5', color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer', opacity: busy ? 0.6 : 1 }}
          >
            {busy ? 'Saving…' : 'Send rating'}
          </button>
        </>
      )}
      {error && <p role="alert" style={{ margin: '8px 0 0', fontSize: 13, color: '#b91c1c' }}>{error}</p>}
    </section>
  )
}
