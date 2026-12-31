'use client'

import { useState } from 'react'
import Image from 'next/image'
import { IMAGE_HOSTS } from '@/lib/imageHosts.mjs'

function canResize(src) {
  try {
    const url = new URL(src)
    return url.protocol === 'https:' && IMAGE_HOSTS.includes(url.host)
  } catch {
    return false
  }
}

/**
 * An uploaded photo that fills its box, sent at the size it is shown at.
 * `width` / `height` are the box in pixels; `sizes` is for boxes that grow with
 * the screen. Falls back to the original file if it can't be resized.
 */
export default function Photo({ src, alt = '', width, height, sizes, priority = false, style }) {
  const [failedSrc, setFailedSrc] = useState(null)
  const box = { width: '100%', height: '100%', objectFit: 'cover', display: 'block', ...style }

  if (!canResize(src) || failedSrc === src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt={alt} width={width} height={height} loading={priority ? 'eager' : 'lazy'} decoding="async" style={box} />
    )
  }

  return (
    <Image src={src} alt={alt} width={width} height={height} sizes={sizes} priority={priority} onError={() => setFailedSrc(src)} style={box} />
  )
}
