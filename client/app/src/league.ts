export type LeagueEntry = {
  rank: number
  handle: string
  display_name: string
  avatar_url: string
  lessons: number
  xp: number
  best_wpm: number
}

export type LeagueMe = {
  opted_in: boolean
  rank: number
  handle: string
  display_name: string
  avatar_url: string
  lessons: number
  xp: number
  best_wpm: number
}

export type DailyLeague = {
  day: string
  resets_at: string
  entries: LeagueEntry[]
  me: LeagueMe
}

export type DailyLeagueResult = { league: DailyLeague } | { error: 'unauthorized' | 'unavailable' } | { error: 'throttled'; retryAt: number }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function parseEntry(value: unknown): LeagueEntry | null {
  if (!isRecord(value)) return null
  if (!isString(value.handle) || !isString(value.display_name)) return null
  const avatar = value.avatar_url === undefined ? '' : value.avatar_url
  if (!isString(avatar)) return null
  if (!isFiniteNumber(value.rank) || !isFiniteNumber(value.lessons) || !isFiniteNumber(value.xp) || !isFiniteNumber(value.best_wpm)) return null
  return {
    rank: value.rank,
    handle: value.handle,
    display_name: value.display_name,
    avatar_url: avatar,
    lessons: value.lessons,
    xp: value.xp,
    best_wpm: value.best_wpm,
  }
}

function parseMe(value: unknown): LeagueMe | null {
  if (!isRecord(value) || typeof value.opted_in !== 'boolean') return null
  if (!isString(value.handle) || !isString(value.display_name)) return null
  const avatar = value.avatar_url === undefined ? '' : value.avatar_url
  if (!isString(avatar)) return null
  if (!isFiniteNumber(value.rank) || !isFiniteNumber(value.lessons) || !isFiniteNumber(value.xp) || !isFiniteNumber(value.best_wpm)) return null
  return {
    opted_in: value.opted_in,
    rank: value.rank,
    handle: value.handle,
    display_name: value.display_name,
    avatar_url: avatar,
    lessons: value.lessons,
    xp: value.xp,
    best_wpm: value.best_wpm,
  }
}

/** Parse the daily league payload; malformed responses are treated as unavailable. */
export function parseDailyLeague(value: unknown): DailyLeague | null {
  if (!isRecord(value)) return null
  if (!isString(value.day) || !DAY_PATTERN.test(value.day)) return null
  if (!isString(value.resets_at) || !Number.isFinite(Date.parse(value.resets_at))) return null
  if (!Array.isArray(value.entries)) return null
  const entries: LeagueEntry[] = []
  for (const raw of value.entries) {
    const entry = parseEntry(raw)
    if (!entry) return null
    entries.push(entry)
  }
  const me = parseMe(value.me)
  if (!me) return null
  return { day: value.day, resets_at: value.resets_at, entries, me }
}

/** Milliseconds until the next UTC midnight reset; past or invalid values give 0. */
export function millisecondsUntilReset(resetsAt: string, nowMs: number = Date.now()): number {
  const target = Date.parse(resetsAt)
  if (!Number.isFinite(target)) return 0
  return Math.max(0, target - nowMs)
}

/** Short live countdown for the league header. */
export function countdownLabel(resetsAt: string, nowMs: number = Date.now()): string {
  const remaining = millisecondsUntilReset(resetsAt, nowMs)
  if (remaining <= 0) return 'Resetting now…'
  const totalSeconds = Math.ceil(remaining / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const parts: string[] = []
  if (hours > 0) parts.push(`${hours}h`)
  if (hours > 0 || minutes > 0) parts.push(`${minutes}m`)
  parts.push(`${seconds}s`)
  return `Resets in ${parts.join(' ')}`
}

/** UTC day label for a YYYY-MM-DD date, such as "Dec 17". */
export function leagueDayLabel(day: string): string {
  const match = DAY_PATTERN.exec(day)
  if (!match) return day
  const month = Number(match[2])
  const date = Number(match[3])
  if (month < 1 || month > 12) return day
  return `${MONTHS[month - 1]} ${date}`
}

/** A target that beats the displayed score even if both tie-breakers go against us. */
export function leagueGoal({ me, entries }: DailyLeague): string {
  if (!me.opted_in) return 'Your scores stay off the board. Join with a public profile and league visibility on.'
  if (!me.lessons) return entries.length ? 'Finish a lesson to join today’s race.' : 'Be the first to finish a lesson today!'
  if (!me.rank) return 'Your score is saved. Check back for your rank.'
  if (me.rank === 1) return 'You’re leading the league. Keep that top spot!'
  const target = entries.find(entry => entry.rank === Math.min(me.rank - 1, 20))
  if (!target) return 'Keep typing to climb the standings.'
  const gap = target.lessons - me.lessons + 1
  if (gap < 1) return 'Standings are changing. Keep typing!'
  return `${gap} more lesson${gap === 1 ? '' : 's'} to pass #${target.rank}.`
}
