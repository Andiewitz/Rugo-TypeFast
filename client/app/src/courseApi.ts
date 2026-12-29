import { apiRequest } from './apiRetry'
import { apiBaseURL } from './auth/config'
import { parseLesson, type ServerLesson } from './courseLesson'
import { levelKey } from './progressMerge'

/** A missing or unusable response selects the bundled course. */
export async function fetchLesson(edition: string, index: number, signal: AbortSignal): Promise<ServerLesson | null> {
  const key = levelKey(index)
  if (!key) return null
  const url = `${apiBaseURL}/v1/courses/${encodeURIComponent(edition)}/lessons/${encodeURIComponent(key)}`
  try {
    const response = await apiRequest('lesson', url, { signal: AbortSignal.any([signal, AbortSignal.timeout(2400)]) })
    if (!response.ok) return null
    return parseLesson(await response.json(), edition, index)
  } catch {
    return null
  }
}
