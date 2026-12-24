import { accountStorage } from './accountStorage.ts'
export type ShareResultInput = {
  lessonName: string
  wpm: number
  accuracy: number
  stars: number
  streak?: number
  todayLessons?: number
  leagueRank?: number | null
}

export type ClipboardLike = { writeText: (text: string) => Promise<void> }
export type ShareNavigator = { share?: (data: { title?: string; text?: string }) => Promise<void> }
export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed'

const HANDLE_PATTERN = /^[a-z0-9_]{3,20}$/
const HANDLE_KEY = 'rugo-profile-handle-v1'

function finite(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
}

/** Short result text for sharing. It never includes email or raw seconds. */
export function resultShareText(input: ShareResultInput): string {
  const parts = [
    `I cleared ${input.lessonName || 'a lesson'} on Rugo with ${finite(input.wpm)} WPM and ${finite(input.accuracy)}% accuracy.`,
    `${Math.min(3, finite(input.stars))}/3 stars.`,
  ]
  if (input.streak && input.streak > 0) parts.push(`${finite(input.streak)}-day streak.`)
  if (input.todayLessons && input.todayLessons > 0) parts.push(`${finite(input.todayLessons)} lesson${input.todayLessons === 1 ? '' : 's'} today.`)
  if (input.leagueRank && input.leagueRank > 0) parts.push(`#${finite(input.leagueRank)} in today's league.`)
  return parts.join(' ')
}

export function normalizeHandle(value: string): string | null {
  const handle = value.trim().toLowerCase()
  return HANDLE_PATTERN.test(handle) ? handle : null
}

/** Public profile link when a handle exists, otherwise the app home link. */
export function inviteLink(origin: string, handle?: string | null): string {
  const base = origin.replace(/\/+$/, '')
  const clean = handle ? normalizeHandle(handle) : null
  return clean ? `${base}/u/${clean}` : `${base}/`
}

export function readCachedHandle(storage: { getItem: (key: string) => string | null } | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined): string | null {
  if (!storage) return null
  try {
    const value = storage.getItem(HANDLE_KEY)
    return value ? normalizeHandle(value) : null
  } catch {
    return null
  }
}

export function writeCachedHandle(handle: string, storage: { setItem: (key: string, value: string) => void } | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined): boolean {
  const clean = normalizeHandle(handle)
  if (!storage || !clean) return false
  try {
    storage.setItem(HANDLE_KEY, clean)
    return true
  } catch {
    return false
  }
}

export async function copyText(text: string, clipboard: ClipboardLike | undefined = typeof navigator !== 'undefined' ? navigator.clipboard : undefined): Promise<boolean> {
  if (!clipboard) return false
  try {
    await clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Use the native share sheet when present, otherwise copy the text. */
export async function shareResult(
  text: string,
  nav: ShareNavigator | undefined = typeof navigator !== 'undefined' ? navigator : undefined,
  clipboard: ClipboardLike | undefined = typeof navigator !== 'undefined' ? navigator.clipboard : undefined,
): Promise<ShareOutcome> {
  if (nav?.share) {
    try {
      await nav.share({ title: 'Rugo typing result', text })
      return 'shared'
    } catch (error) {
      if (error && typeof error === 'object' && 'name' in error && (error as { name?: string }).name === 'AbortError') return 'cancelled'
    }
  }
  return await copyText(text, clipboard) ? 'copied' : 'failed'
}

export function cachePublicHandle(userId: string, profile: { handle: string; visibility: string }) {
  const storage = accountStorage(userId)
  if (profile.visibility === 'public') return writeCachedHandle(profile.handle, storage)
  try { storage.removeItem(HANDLE_KEY) } catch { return false }
  return true
}
