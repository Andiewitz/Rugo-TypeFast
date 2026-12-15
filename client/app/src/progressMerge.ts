import { lessons } from './curriculum.ts'
import type { Progress } from './progress.ts'

// The server stores one row per level, keyed by chapter and level number. The
// key is stable across curriculum edits that reorder or rename drills.
export type ServerLevel = { key: string; stars: number; best_wpm: number; clears: number; seconds: number }
export type ServerSummary = { levels_cleared?: number; stars?: number; xp?: number; best_wpm?: number; lessons?: number; seconds?: number }
export type ServerToday = { day?: string; lessons?: number; seconds?: number; xp?: number; best_wpm?: number }
export type ServerProgress = { edition_id?: string; activity_days?: string[]; today?: ServerToday; summary?: ServerSummary; levels?: ServerLevel[] }
export type ImportLevel = { key: string; stars: number; best_wpm: number }

const KEY_PATTERN = /^c([0-9]{1,2})l([0-9]{1,2})$/

export function levelKey(index: number): string | null {
  const lesson = lessons[index]
  return lesson ? `c${lesson.chapterIndex + 1}l${lesson.levelIndex + 1}` : null
}

export function levelIndex(key: string): number {
  const match = KEY_PATTERN.exec(key)
  if (!match) return -1
  const chapter = Number(match[1])
  const level = Number(match[2])
  return lessons.findIndex(lesson => lesson.chapterIndex + 1 === chapter && lesson.levelIndex + 1 === level)
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

/**
 * Levels this device cleared that the server does not know about, or knows
 * with fewer stars. Signing in uploads these so an old account is not empty
 * on a second device. Per-level time is not tracked in the browser, so the
 * imported WPM is left at zero rather than guessed.
 */
export function progressToImport(local: Progress, server: ServerProgress | null): ImportLevel[] {
  const saved = new Map<string, number>()
  for (const level of server?.levels ?? []) {
    if (level && typeof level.key === 'string') saved.set(level.key, Math.min(3, count(level.stars)))
  }

  const levels: ImportLevel[] = []
  const cleared = Math.min(local.completed, lessons.length)
  for (let index = 0; index < cleared; index += 1) {
    const key = levelKey(index)
    if (!key) continue
    const earned = Math.min(3, count(local.stars[index]))
    if (earned <= (saved.get(key) ?? -1)) continue
    levels.push({ key, stars: earned, best_wpm: 0 })
  }
  return levels
}

/**
 * Folds a server snapshot into local progress without ever lowering a value.
 * The device stays authoritative: it can hold unsynced clears, so totals take
 * the larger side instead of being overwritten. Activity dates and today's
 * totals stay local because the table does not store daily activity.
 */
export function mergeServerProgress(local: Progress, server: ServerProgress | null): Progress {
  if (!server || !Array.isArray(server.levels)) return local

  let completed = local.completed
  const stars = [...local.stars]
  const unearnedLevels = [...local.unearnedLevels]

  for (const level of server.levels) {
    if (!level || typeof level.key !== 'string') continue
    const index = levelIndex(level.key)
    if (index < 0) continue
    completed = Math.max(completed, index + 1)
    stars[index] = Math.max(stars[index] || 0, Math.min(3, count(level.stars)))
    const unearned = unearnedLevels.indexOf(index)
    if (unearned >= 0) unearnedLevels.splice(unearned, 1)
  }

  const summary = server.summary || {}
  return {
    ...local,
    completed,
    stars,
    unearnedLevels,
    xp: Math.max(local.xp, count(summary.xp)),
    bestWpm: Math.max(local.bestWpm, count(summary.best_wpm)),
    lessons: Math.max(local.lessons, count(summary.lessons)),
    seconds: Math.max(local.seconds, count(summary.seconds)),
  }
}
