import { utcDayKey } from './dayBoundary.ts'
import { lessons } from './curriculum.ts'
import { isFirstClear, sanitizeCompleted, sanitizeUnearnedLevels } from './courseProgress.ts'
import { sanitizeStars } from './components/lesson/savedStars.ts'
import { resetDailyTotals } from './dailyProgress.ts'
import { clearLegacyBlob, initialProgress, readLegacyBlob, type Progress } from './progress.ts'
import { levelIndex, progressToImport } from './progressMerge.ts'
import { migrateCourseProgress, sanitizeArchivedCourse } from './courseProgress.ts'
import type { DeviceTotals } from './progressSync.ts'
import type { ServerProgress } from './progressMerge.ts'
import { recordBestStars } from './components/lesson/stars.ts'
import type { Completion, SendOutcome } from './progressSync.ts'

// The server is the source of truth for progress (CockroachDB plan Stage 3).
// This module derives the same `Progress` shape the components already read
// from a server snapshot, keeps a per-account cache of the last snapshot for
// instant/offline display, and holds completions the server has not yet
// confirmed in a per-account pending queue. The browser never decides XP,
// stars, or completion counts on its own: those come back with the snapshot
// (and, for a just-finished level, the pending entry and the optimistic
// apply below are replaced by the next snapshot).

export type CacheStorage = {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

function defaultStorage(): CacheStorage | undefined {
  try {
    return localStorage
  } catch {
    return undefined
  }
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function cleanDays(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const days = (value as unknown[]).filter((day): day is string => typeof day === 'string' && DAY_PATTERN.test(day))
  return [...new Set(days)].sort()
}

/**
 * Derive display progress from a server snapshot. `completed` is the highest
 * cleared level plus one (the path frontier the UI expects); levels below
 * that frontier with no server row are the unearned ones. Today comes from
 * the snapshot's own day slice, never from local guesses; if the snapshot's
 * day is not the current UTC day, today's totals start at zero.
 */
export function progressFromSnapshot(snapshot: ServerProgress | null, today: string = utcDayKey()): Progress | null {
  if (!snapshot || !Array.isArray(snapshot.levels)) return null

  const stars = sanitizeStars(new Array(lessons.length).fill(0), lessons.length)
  const cleared = new Set<number>()
  for (const level of snapshot.levels) {
    if (!level || typeof level.key !== 'string') continue
    const index = levelIndex(level.key)
    if (index < 0) continue
    cleared.add(index)
    stars[index] = Math.max(stars[index] || 0, Math.min(3, count(level.stars)))
  }

  const completed = cleared.size ? Math.max(...cleared) + 1 : 0
  const unearnedLevels = Array.from({ length: completed }, (_, index) => index).filter(index => !cleared.has(index))
  const summary = snapshot.summary || {}
  const serverToday = snapshot.today && snapshot.today.day === today ? snapshot.today : null

  return {
    ...initialProgress(),
    completed: sanitizeCompleted(completed, lessons.length),
    stars,
    unearnedLevels,
    xp: count(summary.xp),
    bestWpm: count(summary.best_wpm),
    lessons: count(summary.lessons),
    seconds: count(summary.seconds),
    dates: cleanDays(snapshot.activity_days),
    today,
    todayLessons: serverToday ? count(serverToday.lessons) : 0,
    todaySeconds: serverToday ? count(serverToday.seconds) : 0,
    todayBest: serverToday ? count(serverToday.best_wpm) : 0,
  }
}

/**
 * Show a just-cleared level right away, before the server confirms it. The
 * next snapshot replaces this entirely; the pending queue entry is what
 * guarantees the clear reaches the server exactly once.
 */
export function applyCompletion(progress: Progress, index: number, stars: number, wpm: number, seconds: number): Progress {
  const today = utcDayKey()
  const base = resetDailyTotals(progress, today)
  const firstClear = isFirstClear(base, index)
  const skipped = Array.from({ length: Math.max(0, index - base.completed) }, (_, offset) => base.completed + offset)
  return {
    ...base,
    completed: Math.max(base.completed, index + 1),
    stars: recordBestStars(base.stars, index, stars),
    unearnedLevels: [...new Set([...base.unearnedLevels, ...skipped])].filter(level => level !== index),
    xp: base.xp + (firstClear ? 20 : 0),
    bestWpm: Math.max(base.bestWpm, wpm),
    lessons: base.lessons + 1,
    seconds: base.seconds + seconds,
    dates: base.dates.includes(today) ? base.dates : [...base.dates, today],
    todayLessons: base.todayLessons + 1,
    todaySeconds: base.todaySeconds + seconds,
    todayBest: Math.max(base.todayBest, wpm),
  }
}

// --- Per-account cache -----------------------------------------------------

export const progressCacheKey = (userId: string) => `rugo-progress-cache-${userId}`
export const pendingKey = (userId: string) => `rugo-pending-${userId}`

function sanitizeCached(value: unknown): Progress | null {
  if (!value || typeof value !== 'object') return null
  const cached = value as Partial<Progress>
  if (typeof cached.completed !== 'number' || !Array.isArray(cached.dates)) return null
  const merged: Progress = {
    ...initialProgress(),
    ...cached,
    completed: sanitizeCompleted(cached.completed, lessons.length),
    stars: sanitizeStars(cached.stars, lessons.length),
    unearnedLevels: sanitizeUnearnedLevels(cached.unearnedLevels, lessons.length),
    xp: count(cached.xp),
    bestWpm: count(cached.bestWpm),
    lessons: count(cached.lessons),
    seconds: count(cached.seconds),
    dates: cleanDays(cached.dates),
    today: typeof cached.today === 'string' && DAY_PATTERN.test(cached.today) ? cached.today : utcDayKey(),
    todayLessons: count(cached.todayLessons),
    todaySeconds: count(cached.todaySeconds),
    todayBest: count(cached.todayBest),
    legacyCourse: undefined,
    previousCourse: undefined,
  }
  return resetDailyTotals(merged, utcDayKey())
}

/** The last snapshot-derived progress for this account, or null. */
export function readProgressCache(userId: string, storage: CacheStorage | undefined = defaultStorage()): Progress | null {
  if (!storage || !userId) return null
  try {
    return sanitizeCached(JSON.parse(storage.getItem(progressCacheKey(userId)) || 'null'))
  } catch {
    return null
  }
}

/** Replace this account's cache wholesale. Returns false when storage failed. */
export function writeProgressCache(userId: string, progress: Progress, storage: CacheStorage | undefined = defaultStorage()): boolean {
  if (!storage || !userId) return false
  try {
    storage.setItem(progressCacheKey(userId), JSON.stringify(progress))
    return true
  } catch {
    return false
  }
}

/** Drop this account's cached copy (on sign-out). Pending entries stay. */
export function clearProgressCache(userId: string, storage: CacheStorage | undefined = defaultStorage()): void {
  if (!storage || !userId) return
  try {
    storage.removeItem(progressCacheKey(userId))
  } catch {
    // Nothing to clean up in a browser that refuses storage.
  }
}

// --- Per-account pending queue ---------------------------------------------

export type PendingCompletion = Completion & { rejected?: boolean; retryAt?: number }

// A failed write must shadow stale storage, including when an acknowledged
// item cannot be removed. Otherwise the flush loop sends that id forever.
const volatileQueues = new Map<string, PendingCompletion[]>()

/** Completions saved for this account that the server has not confirmed. */
export function readPending(userId: string, storage: CacheStorage | undefined = defaultStorage()): PendingCompletion[] {
  if (!userId) return []
  const fallback = volatileQueues.get(userId)
  if (fallback) return fallback.slice()
  if (!storage) return []
  try {
    const value = JSON.parse(storage.getItem(pendingKey(userId)) || 'null')
    if (!Array.isArray(value)) return []
    return value.filter((entry): entry is PendingCompletion =>
      !!entry && typeof entry === 'object'
      && typeof entry.level_key === 'string'
      && typeof entry.completion_id === 'string' && entry.completion_id.length > 0)
  } catch {
    return []
  }
}

function writePending(userId: string, queue: PendingCompletion[], storage: CacheStorage | undefined): boolean {
  if (storage) {
    try {
      const serialized = JSON.stringify(queue)
      storage.setItem(pendingKey(userId), serialized)
      if (storage.getItem(pendingKey(userId)) !== serialized) {
        volatileQueues.set(userId, queue)
        return false
      }
      volatileQueues.delete(userId)
      return true
    } catch {
      // Keep the original id available to the network sender and retries.
    }
  }
  volatileQueues.set(userId, queue)
  return false
}

/**
 * Save a completion before its first send. Persisting the `completion_id`
 * first is what makes a retry the same completion, so the server counts it
 * once even when the first response never arrived.
 */
export function enqueuePending(userId: string, completion: PendingCompletion, storage: CacheStorage | undefined = defaultStorage()): boolean {
  if (!userId) return false
  const queue = readPending(userId, storage)
  if (queue.some(entry => entry.completion_id === completion.completion_id)) return !volatileQueues.has(userId)
  return writePending(userId, [...queue, completion], storage)
}

type Delivery = import('./apiRetry.ts').Cooldown | 'confirmed' | 'rejected' | 'pending' | 'unauthorized'
type Sender = (accessToken: string, completion: Completion) => Promise<SendOutcome>
type ActiveFlush = { token: string; manual: boolean; result: Promise<Delivery> }
const flushing = new Map<string, ActiveFlush>()

/** One writer per account. Join equivalent work, but never lose a new login
 * or an explicit retry behind a background delivery. Every waiter receives
 * the same outcome, even when its own sender did not run. */
export function flushPendingCompletions(
  userId: string,
  token: string,
  send: Sender,
  storage: CacheStorage | undefined = defaultStorage(),
  manual = false,
): Promise<Delivery> {
  if (!userId || !token) return Promise.resolve('unauthorized')
  const active = flushing.get(userId)
  if (active) {
    if (active.token === token && (!manual || active.manual)) return active.result
    return active.result.then(() => flushPendingCompletions(userId, token, send, storage, manual))
  }

  const result = deliverQueue(userId, token, send, storage, manual)
    .finally(() => flushing.delete(userId))
  flushing.set(userId, { token, manual, result })
  return result
}

async function deliverQueue(
  userId: string, token: string, send: Sender, storage: CacheStorage | undefined, manual: boolean,
): Promise<Delivery> {
  const attempted = new Set<string>()
  for (;;) {
    const queue = readPending(userId, storage)
    const next = queue.find(entry => !attempted.has(entry.completion_id) && (!entry.rejected || manual))
    if (!next) return queue.length === 0 ? 'confirmed' : 'rejected'
    attempted.add(next.completion_id)
    const payload = { ...next }
    if (next.retryAt && next.retryAt > Date.now()) return { retryAt: next.retryAt }
    delete payload.rejected
    delete payload.retryAt
    let sent: SendOutcome
    try {
      sent = await send(token, payload)
    } catch {
      return 'pending'
    }
    if (typeof sent === 'object') {
      // A reload or another tab should honor the same server deadline.
      const { retryAt } = sent
      if (retryAt > Date.now()) {
        writePending(userId, readPending(userId, storage).map(entry =>
          entry.completion_id === next.completion_id ? { ...entry, retryAt } : entry), storage)
      }
      return sent
    }
    if (sent === 'unauthorized') return 'unauthorized'
    if (!sent) return 'pending'

    // A lesson may have finished during the request. Only change this ID.
    const latest = readPending(userId, storage)
    const matches = (entry: PendingCompletion) => entry.completion_id === next.completion_id
    writePending(userId, sent === 'rejected'
      ? latest.map(entry => matches(entry) ? { ...entry, rejected: true } : entry)
      : latest.filter(entry => !matches(entry)), storage)
  }
}

// --- One-time device import (Stage 4) --------------------------------------


/** Parse the old `rugo-progress` blob into display progress. This is the
 *  one-time import reader only; nothing in the app reads it as truth. A
 *  blob without `courseVersion` is treated as the old six-level course
 *  and archived by `migrateCourseProgress`, matching what previous
 *  builds showed before the import.
 */
function readLegacyProgress(storage: CacheStorage): Progress {
  try {
    const value = JSON.parse(storage.getItem('rugo-progress') || 'null')
    if (!value || typeof value.completed !== 'number' || !Array.isArray(value.dates)) return initialProgress()
    const migrated = migrateCourseProgress(value)
    const merged: Progress = {
      ...initialProgress(),
      ...migrated,
      completed: sanitizeCompleted(migrated.completed, lessons.length),
      stars: sanitizeStars(migrated.stars, lessons.length),
      unearnedLevels: sanitizeUnearnedLevels(migrated.unearnedLevels, lessons.length),
      legacyCourse: sanitizeArchivedCourse(migrated.legacyCourse),
      previousCourse: sanitizeArchivedCourse(migrated.previousCourse),
    }
    return resetDailyTotals(merged, utcDayKey())
  } catch {
    return initialProgress()
  }
}

/**
 * The old browser blob, if any, as import-ready progress. This reader
 * runs it through the same sanitizers a returning device always used, and
 * `progressToImport` maps cleared indexes to level keys. The archived-course
 * fields are dropped on purpose: the server course is the only history that
 * survives, and archived stars must never resurrect if the blob is replayed.
 * Activity dates ride along for the streak list only — the server never
 * fabricates a daily rollup from them.
 */
export function legacyProgressToImport(
  storage: CacheStorage | undefined = defaultStorage(),
): { levels: ReturnType<typeof progressToImport>; totals: DeviceTotals } | null {
  if (!storage) return null
  if (!readLegacyBlob(storage)) return null
  const local = readLegacyProgress(storage)
  const levels = progressToImport(local, null)
  const totals: DeviceTotals = {
    lessons: local.lessons,
    seconds: local.seconds,
    best_wpm: local.bestWpm,
    activity_days: cleanDays(local.dates),
  }
  if (levels.length === 0 && totals.lessons === 0 && totals.seconds === 0 && (totals.activity_days?.length ?? 0) === 0) return null
  return { levels, totals }
}

/**
 * Run the one-time import for a signed-in account. The blob is cleared only
 * after the server accepts the batch, so a failed send retries on the next
 * sign-in load. Because the server import is idempotent, a retry that lands
 * twice changes nothing.
 */
export async function importLegacyProgress(
  accessToken: string,
  send: (accessToken: string, levels: ReturnType<typeof progressToImport>, totals: DeviceTotals) => Promise<boolean>,
  storage: CacheStorage | undefined = defaultStorage(),
): Promise<boolean> {
  const batch = legacyProgressToImport(storage)
  if (!batch) return true
  const accepted = await send(accessToken, batch.levels, batch.totals)
  if (accepted) clearLegacyBlob(storage)
  return accepted
}
