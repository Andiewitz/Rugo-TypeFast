import { apiBaseURL } from './auth/config'
import type { ImportLevel, ServerProgress } from './progressMerge'

export type DeviceTotals = { lessons: number; seconds: number; best_wpm: number }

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
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (!response.ok) return null
    return await response.json() as ServerProgress
  } catch {
    return null
  }
}

/**
 * Upload levels this device cleared before signing in. Safe to repeat: the
 * server only raises stars and WPM and never counts a level twice.
 */
export async function importServerProgress(accessToken: string, levels: ImportLevel[], totals: DeviceTotals): Promise<void> {
  try {
    await fetch(`${apiBaseURL}/v1/progress`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ levels, totals }),
    })
  } catch {
    // The local copy is untouched; the next sign-in retries the backfill.
  }
}

/**
 * Report one cleared level. Local progress is already saved, so a failed
 * request costs nothing on this device; the next sign-in merges what the
 * server did receive.
 */
export async function sendCompletion(accessToken: string, completion: Completion): Promise<void> {
  try {
    await fetch(`${apiBaseURL}/v1/progress/completions`, {
      method: 'POST',
      keepalive: true,
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(completion),
    })
  } catch {
    // Offline or the API rejected it; the device keeps the result.
  }
}
