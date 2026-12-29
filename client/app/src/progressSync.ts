import { apiRequest, retryDeadline, retryTime, type Cooldown } from './apiRetry'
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
    const response = await apiRequest('progress', `${apiBaseURL}/v1/progress`, {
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
    return (await apiRequest('import', `${apiBaseURL}/v1/progress`, {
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
export type SendOutcome = Cooldown | boolean | 'rejected' | 'unauthorized'

export async function sendCompletion(accessToken: string, completion: Completion): Promise<SendOutcome> {
  try {
    const response = await apiRequest('save', `${apiBaseURL}/v1/progress/completions`, {
      method: 'POST',
      keepalive: true,
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(completion),
      signal: AbortSignal.timeout(10000),
    })
    if (response.status === 429) return { retryAt: retryTime(response.headers.get('Retry-After')) }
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
  onDelivery: (state: SyncState, rejected: number, retryAt?: number) => void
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
  if (typeof outcome === 'object') {
    onDelivery('throttled', rejected.length, outcome.retryAt)
    return null
  }
  const state = outcome === 'unauthorized' ? 'unauthorized'
    : rejected.some(entry => entry.completion_id === completionId) ? 'rejected'
    : queue.some(entry => !entry.rejected) ? 'pending' : 'confirmed'
  onDelivery(state, rejected.length)
  if (state === 'unauthorized') return null

  const server = await fetchServerProgress(token)
  // A lost response may leave an already-counted ID in the queue.
  // Never add pending completions to a server snapshot.
  if (!current()) return null
  const deadline = Math.max(retryDeadline('import'), retryDeadline('progress'))
  if (deadline > Date.now()) onDelivery('throttled', rejected.length, deadline)
  if (!server) return null
  const progress = progressFromSnapshot(server)
  return progress ? { edition: server.edition_id, progress } : null
}
