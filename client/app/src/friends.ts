export const FRIENDS_KEY = 'rugo-friends-v1'
export const MAX_FRIENDS = 8

const HANDLE_PATTERN = /^[a-z0-9_]{3,20}$/

export type FriendEntry = {
  rank: number
  handle: string
  display_name: string
  avatar_url: string
  lessons: number
  xp: number
  best_wpm: number
}

export type FriendSummary = {
  count: number
  onBoard: number
  message: string
}

function defaultStorage(): { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void } | undefined {
  try { return localStorage } catch { return undefined }
}

export function normalizeFriendHandle(value: string): string | null {
  const handle = value.trim().replace(/^@+/, '').toLowerCase()
  return HANDLE_PATTERN.test(handle) ? handle : null
}

function cleanList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const handles: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const handle = normalizeFriendHandle(item)
    if (handle && !handles.includes(handle)) handles.push(handle)
    if (handles.length >= MAX_FRIENDS) break
  }
  return handles
}

export function readFriends(storage: { getItem: (key: string) => string | null } | undefined = defaultStorage()): string[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(FRIENDS_KEY)
    return raw ? cleanList(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

export function writeFriends(handles: string[], storage: { setItem: (key: string, value: string) => void } | undefined = defaultStorage()): boolean {
  if (!storage) return false
  try {
    storage.setItem(FRIENDS_KEY, JSON.stringify(cleanList(handles)))
    return true
  } catch {
    return false
  }
}

export function addFriend(handle: string, storage: { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void } | undefined = defaultStorage()): { friends: string[]; error: string | null } {
  const clean = normalizeFriendHandle(handle)
  if (!clean) return { friends: readFriends(storage), error: 'Enter a handle with 3–20 lowercase letters, numbers, or underscores.' }
  const current = readFriends(storage)
  if (current.includes(clean)) return { friends: current, error: 'That friend is already on your list.' }
  if (current.length >= MAX_FRIENDS) return { friends: current, error: `You can follow up to ${MAX_FRIENDS} friends on this device.` }
  const next = [...current, clean]
  if (!writeFriends(next, storage)) return { friends: current, error: 'Enable device storage to save this list.' }
  return { friends: next, error: null }
}

export function removeFriend(handle: string, storage: { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void } | undefined = defaultStorage()): string[] {
  const clean = normalizeFriendHandle(handle)
  const current = readFriends(storage)
  const next = clean ? current.filter(item => item !== clean) : current
  if (next.length !== current.length && !writeFriends(next, storage)) return current
  return next
}

/** Friends that appear on today's board, in board order. */
export function friendStandings(entries: FriendEntry[], friends: string[]): FriendEntry[] {
  const wanted = new Set(cleanList(friends))
  return entries.filter(entry => wanted.has(entry.handle.toLowerCase()))
}

export function friendSummary(entries: FriendEntry[], friends: string[]): FriendSummary {
  const list = cleanList(friends)
  const onBoard = friendStandings(entries, list).length
  const message = list.length === 0
    ? 'Add a friend handle to highlight them on today\'s board.'
    : onBoard === 0
      ? 'None of your friends are in today\'s top 20 yet.'
      : `${onBoard} of ${list.length} friend${list.length === 1 ? '' : 's'} on today's board.`
  return { count: list.length, onBoard, message }
}

type ListStorage = Pick<Storage, 'getItem' | 'setItem'>

/** Only called on an explicit import. Never bind a shared list on sign-in. */
export function importWatchlist(target: ListStorage, legacy = defaultStorage(), self = '') {
  const current = readFriends(target)
  const saved = readFriends(legacy).filter(handle => handle !== self)
  const merged = [...new Set([...current, ...saved])]
  if (merged.length > MAX_FRIENDS) return { friends: current, error: 'Remove some handles first. The combined list exceeds eight.' }
  if (!legacy || !writeFriends(merged, target)) return { friends: current, error: 'Could not save to this device.' }
  try {
    legacy.setItem(FRIENDS_KEY, '[]')
  } catch {
    return { friends: merged, error: 'Imported, but the shared list could not be cleared.' }
  }
  return { friends: merged, error: null }
}
