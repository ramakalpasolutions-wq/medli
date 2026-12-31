'use client'

import useSWR from 'swr'

const fetcher = async (url) => {
  const res = await fetch(url)
  const json = await res.json()
  if (!json.success) throw new Error(json.error || 'Could not load the numbers')
  return json.data
}

/** Live counts: { hospitals, labs, doctors, patients, rating }, or undefined until loaded. */
export function usePublicStats() {
  const { data } = useSWR('/api/public/stats', fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 5 * 60 * 1000,
  })
  return data
}

/** 1 → "1 hospital", 14 → "14 hospitals" */
export const countLabel = (n, word) => `${n.toLocaleString('en-IN')} ${word}${n === 1 ? '' : 's'}`
