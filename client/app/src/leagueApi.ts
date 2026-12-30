import { apiRequest, retryTime } from './apiRetry'
import { apiBaseURL } from './auth/config'
import { parseDailyLeague, type DailyLeagueResult } from './league.ts'

/** Read the signed-in account's current UTC-day league. */
export async function fetchDailyLeague(accessToken: string, signal?: AbortSignal, view: 'board' | 'standing' = 'board'): Promise<DailyLeagueResult> {
  try {
    const query = view === 'standing' ? '?view=standing' : ''
    const response = await apiRequest('league', `${apiBaseURL}/v1/leagues/daily${query}`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    })
    if (response.status === 429) return { error: 'throttled', retryAt: retryTime(response.headers.get('Retry-After')) }
    if (response.status === 401 || response.status === 403) return { error: 'unauthorized' }
    if (!response.ok) return { error: 'unavailable' }
    const league = parseDailyLeague(await response.json())
    return league ? { league } : { error: 'unavailable' }
  } catch {
    return { error: 'unavailable' }
  }
}
