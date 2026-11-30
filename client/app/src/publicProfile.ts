const publicProfilePathPattern = /^\/u\/([^/]+)\/?$/

/** The handle in a public profile URL, or null when the path is not one. */
export function publicProfileHandle(pathname: string): string | null {
  const match = publicProfilePathPattern.exec(pathname)
  if (!match) return null
  try {
    const handle = decodeURIComponent(match[1]).trim().toLowerCase()
    return handle || null
  } catch {
    return null
  }
}

/** The canonical in-app path for a public profile. */
export function publicProfilePath(handle: string): string {
  return `/u/${encodeURIComponent(handle)}`
}

/** An absolute link that can be pasted into a message or another app. */
export function publicProfileURL(handle: string, origin: string): string {
  return `${origin.replace(/\/+$/, '')}${publicProfilePath(handle)}`
}
