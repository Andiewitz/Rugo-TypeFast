const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function keyFromParts(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Local calendar day, matching the streak and daily-goal day. */
export function localDayKey(date: Date = new Date()): string {
  return keyFromParts(date.getFullYear(), date.getMonth() + 1, date.getDate())
}

/** UTC calendar day, matching the league and quest reset day. */
export function utcDayKey(date: Date = new Date()): string {
  return keyFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
}

export function isValidDayKey(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = DAY_PATTERN.exec(value)
  if (!match) return false
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1) return false
  const check = new Date(Date.UTC(Number(match[1]), month - 1, day))
  return check.getUTCFullYear() === Number(match[1])
    && check.getUTCMonth() === month - 1
    && check.getUTCDate() === day
}

/** Convert a YYYY-MM-DD key to a UTC date at midnight. */
export function dayKeyToDate(day: string): Date | null {
  if (!isValidDayKey(day)) return null
  const [year, month, date] = day.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, date))
}

/** Add or subtract calendar days from a day key. Invalid keys are returned as-is. */
export function addDays(day: string, amount: number): string {
  const date = dayKeyToDate(day)
  if (!date) return day
  date.setUTCDate(date.getUTCDate() + amount)
  return keyFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
}

/** Short label for a day key, such as "Dec 17". */
export function dayLabel(day: string): string {
  const match = DAY_PATTERN.exec(day)
  if (!match) return day
  const month = Number(match[2])
  const date = Number(match[3])
  if (month < 1 || month > 12) return day
  return `${MONTHS[month - 1]} ${date}`
}

export function nextLocalMidnight(now: Date = new Date()): Date {
  const next = new Date(now)
  next.setHours(24, 0, 0, 0)
  return next
}

export function nextUtcMidnight(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
}

export function millisecondsUntil(target: Date, nowMs: number = Date.now()): number {
  return Math.max(0, target.getTime() - nowMs)
}

/** Compact duration such as "5h 2m", "42m", or "less than 1m". */
export function durationLabel(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'less than 1m'
  const minutes = Math.ceil(ms / 60_000)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`
}

export type DayBoundarySummary = {
  localDay: string
  utcDay: string
  localLabel: string
  utcLabel: string
  localResetIn: string
  utcResetIn: string
  sameDay: boolean
}

/** Both boundaries a learner sees: local day for streaks, UTC day for leagues. */
export function dayBoundarySummary(now: Date = new Date()): DayBoundarySummary {
  const localDay = localDayKey(now)
  const utcDay = utcDayKey(now)
  return {
    localDay,
    utcDay,
    localLabel: dayLabel(localDay),
    utcLabel: dayLabel(utcDay),
    localResetIn: durationLabel(millisecondsUntil(nextLocalMidnight(now), now.getTime())),
    utcResetIn: durationLabel(millisecondsUntil(nextUtcMidnight(now), now.getTime())),
    sameDay: localDay === utcDay,
  }
}
