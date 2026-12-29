import { apiRequest, rateLimitMessage } from './apiRetry'
import { apiBaseURL } from './auth/config'

export type ProfileWeekStats = {
  lessons: number
  xp: number
  best_wpm: number
}

export type ProfileStats = {
  unavailable?: boolean
  levels_cleared: number
  stars: number
  xp: number
  lessons: number
  best_wpm: number
  week: ProfileWeekStats
}

export type OwnProfile = {
  handle: string
  display_name: string
  avatar_url: string
  visibility: 'public' | 'private'
  show_on_leaderboard: boolean
  stats: ProfileStats
  created_at: string
  updated_at: string
}

export type ProfileChanges = {
  handle: string
  display_name: string
  avatar_url: string
  visibility: 'public' | 'private'
  show_on_leaderboard: boolean
}

export type PublicProfile = {
  handle: string
  display_name: string
  avatar_url: string
  stats: ProfileStats
  created_at: string
}

export type PublicProfileResult = { profile: PublicProfile } | { error: 'not_found' | 'unavailable' }

type Problem = { code?: string; detail?: string }

/** Read the signed-in account's profile. A signed-out or offline request is silent. */
export async function fetchOwnProfile(accessToken: string): Promise<OwnProfile | null> {
  try {
    const response = await apiRequest('profile', `${apiBaseURL}/v1/profile`, {
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (!response.ok) return null
    return await response.json() as OwnProfile
  } catch {
    return null
  }
}

/** Read a public profile by handle. Private and missing profiles share a 404. */
export async function fetchPublicProfile(handle: string): Promise<PublicProfileResult> {
  try {
    const response = await apiRequest('visitor', `${apiBaseURL}/v1/profiles/${encodeURIComponent(handle)}`, {
      signal: AbortSignal.timeout(10000),
      headers: { Accept: 'application/json' },
    })
    if (response.status === 404) return { error: 'not_found' }
    if (!response.ok) return { error: 'unavailable' }
    return { profile: await response.json() as PublicProfile }
  } catch {
    return { error: 'unavailable' }
  }
}

/** Save a profile and return the server's fresh copy, or a message for the form. */
export async function saveOwnProfile(accessToken: string, changes: ProfileChanges): Promise<{ profile: OwnProfile } | { error: string }> {
  try {
    const response = await apiRequest('edit', `${apiBaseURL}/v1/profile`, {
      method: 'PATCH',
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(changes),
    })
    if (!response.ok) {
      const problem = await response.json().catch((): Problem => ({})) as Problem
      if (response.status === 429) return { error: rateLimitMessage(response) }
      if (response.status === 401) return { error: 'Your session expired. Sign in again.' }
      if (problem.code === 'handle_taken') return { error: 'That handle is already taken.' }
      return { error: problem.detail || 'Could not save your profile. Try again.' }
    }
    return { profile: await response.json() as OwnProfile }
  } catch {
    return { error: 'Could not reach the server. Try again.' }
  }
}
