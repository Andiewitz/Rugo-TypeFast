import { addDays, dayKeyToDate, durationLabel, isValidDayKey, localDayKey, millisecondsUntil, nextLocalMidnight } from './dayBoundary.ts'

export type StreakSummary = {
  current: number
  longest: number
  todayDone: boolean
  atRisk: boolean
  hoursLeftLabel: string
  message: string
}

function cleanDays(dates: string[]): string[] {
  return [...new Set(dates.filter(isValidDayKey))].sort()
}

/** Count consecutive local days ending at today or yesterday. */
export function currentStreak(dates: string[], now: Date = new Date()): number {
  const days = new Set(cleanDays(dates))
  const today = localDayKey(now)
  let cursor = days.has(today) ? today : addDays(today, -1)
  let count = 0
  while (days.has(cursor)) {
    count += 1
    cursor = addDays(cursor, -1)
  }
  return count
}

/** Longest run of consecutive practice days in the whole history. */
export function longestStreak(dates: string[]): number {
  const days = cleanDays(dates)
  let best = 0
  let run = 0
  let previous: string | null = null
  for (const day of days) {
    const current = dayKeyToDate(day)
    const prior = previous ? dayKeyToDate(previous) : null
    const consecutive = current && prior && Math.round((current.getTime() - prior.getTime()) / 86_400_000) === 1
    run = consecutive ? run + 1 : 1
    best = Math.max(best, run)
    previous = day
  }
  return best
}

/** Streak status plus the local-day warning used by the progress panel. */
export function streakSummary(dates: string[], now: Date = new Date()): StreakSummary {
  const current = currentStreak(dates, now)
  const today = localDayKey(now)
  const todayDone = cleanDays(dates).includes(today)
  const atRisk = current > 0 && !todayDone
  const hoursLeftLabel = durationLabel(millisecondsUntil(nextLocalMidnight(now), now.getTime()))
  const message = todayDone
    ? 'You practiced today. Your streak is safe.'
    : current > 0
      ? `Practice today to keep your ${current}-day streak. ${hoursLeftLabel} left in your local day.`
      : 'Finish a lesson today to start a streak.'
  return { current, longest: longestStreak(dates), todayDone, atRisk, hoursLeftLabel, message }
}
