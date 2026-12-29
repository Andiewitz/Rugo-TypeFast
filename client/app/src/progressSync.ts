import { apiBaseURL } from './auth/config'
import type { ImportLevel, ServerProgress } from './progressMerge'
import { flushPendingCompletions, importLegacyProgress, progressFromSnapshot, readPending } from './progressServer'
import type { SyncState } from './dailyLoop'

export type DeviceTotals = { lessons: number; seconds: number; best_wpm: number; activity_days?: string[] }

export type Completion = {
  level_key: string
  stars: number
  wpm: number
  seconds: number
  completion_id: string
}

/** Read the account's saved levels. A signed-out or offline request is silent. */
export async function fetchServerProgress(accessToken: string): Promise<ServerProgress | null> {
  try {
    const response = await fetch(`${apiBaseURL}/v1/progress`, {
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (!response.ok) return null
    return await response.json() as ServerProgress
  } catch {
    return null
  }
}

/**
 * Upload levels this device cleared before signing in. Returns true only
 * when the server accepted the batch, so the caller can clear the old blob.
 * Safe to repeat either way: the server only raises stars and WPM and never
 * counts a level twice, and activity dates only join the streak list.
 */
export async function importServerProgress(accessToken: string, levels: ImportLevel[], totals: DeviceTotals): Promise<boolean> {
  try {
    return (await fetch(`${apiBaseURL}/v1/progress`, {
      method: 'PUT',
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ levels, totals }),
    })).ok
  } catch {
    return false
  }
}

/**
 * Report one cleared level. Returns true only when the server accepted it,
 * so the pending queue keeps the entry (with its persisted completion_id)
 * and retries it later. A network failure and a rejection both keep it:
 * the server is idempotent on completion_id, so a repeat send is safe.
 */
export type SendOutcome = boolean | 'rejected' | 'unauthorized'

export async function sendCompletion(accessToken: string, completion: Completion): Promise<SendOutcome> {
  try {
    const response = await fetch(`${apiBaseURL}/v1/progress/completions`, {
      method: 'POST',
      keepalive: true,
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(completion),
      signal: AbortSignal.timeout(10000),
    })
    if (response.status === 400 || response.status === 422) return 'rejected'
    if (response.status === 401 || response.status === 403) return 'unauthorized'
    return response.ok
  } catch {
    return false
  }
}

type SyncRequest = {
  userId: string
  token: string
  manual: boolean
  completionId: string
  current: () => boolean
  onDelivery: (state: SyncState, rejected: number) => void
}

/** Only the active request may publish delivery status or a new snapshot.
 * Report saves before waiting for the separate snapshot read. */
export async function syncAccountProgress(request: SyncRequest) {
  const { userId, token, current, manual, completionId, onDelivery } = request
  await importLegacyProgress(token, importServerProgress)
  if (!current()) return null

  const outcome = await flushPendingCompletions(userId, token, sendCompletion, undefined, manual)
  if (!current()) return null
  const queue = readPending(userId)
  const rejected = queue.filter(entry => entry.rejected)
  const state = outcome === 'unauthorized' ? 'unauthorized'
    : rejected.some(entry => entry.completion_id === completionId) ? 'rejected'
    : queue.some(entry => !entry.rejected) ? 'pending' : 'confirmed'
  onDelivery(state, rejected.length)
  if (state === 'unauthorized') return null

  const server = await fetchServerProgress(token)
  // A lost response may leave an already-counted ID in the queue.
  // Never add pending completions to a server snapshot.
  if (!current() || !server) return null
  const progress = progressFromSnapshot(server)
  return progress ? { edition: server.edition_id, progress } : null
}

export type ServerLesson = {
  edition_id: string
  level_key: string
  name: string
  chapter_index: number
  level_index: number
  min_wpm: number
  max_mistakes: number
  case_sensitive: boolean
  rounds: string[]
}

/** Read one level's server-assembled rounds. Null means: use the bundled course. */
export async function fetchLesson(editionID: string, levelKey: string): Promise<ServerLesson | null> {
  try {
    const response = await fetch(`${apiBaseURL}/v1/courses/${encodeURIComponent(editionID)}/lessons/${encodeURIComponent(levelKey)}`, { signal: AbortSignal.timeout(2400) })
    if (!response.ok) return null
    const lesson = await response.json() as ServerLesson
    if (!Array.isArray(lesson.rounds) || lesson.rounds.length === 0) return null
    return lesson
  } catch {
    return null
  }
}
