'use client'

import useSWR from 'swr'

const fetcher = (url) => fetch(url).then((r) => r.json()).then((j) => j.data)

/** MEDLI's support { email, phone }. `phone` is null until a real one is set in Settings. */
export function useContact() {
  const { data } = useSWR('/api/public/contact', fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 5 * 60 * 1000,
  })
  return data || { email: 'support@medli.in', phone: null }
}
