export const SPRINT_SECONDS = 60

export function sprintRemainingMs(startedAt: number | null, nowMs: number, durationMs: number = SPRINT_SECONDS * 1000): number {
  if (startedAt === null) return durationMs
  return Math.max(0, durationMs - (nowMs - startedAt))
}

export function sprintFinished(startedAt: number | null, nowMs: number, durationMs: number = SPRINT_SECONDS * 1000): boolean {
  return startedAt !== null && sprintRemainingMs(startedAt, nowMs, durationMs) <= 0
}

// Original position-based scores cannot compete with word-aligned records.
export function legacySprintBest(userId?: string) {
  try {
    const score = Number(localStorage.getItem(`rugo-sprint-best-${userId || 'guest'}`))
    return Number.isSafeInteger(score) && score > 0 ? score : 0
  } catch {
    return 0
  }
}
