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
    // The path frontier also includes levels skipped by placement or migration.
    if (local.unearnedLevels.includes(index)) continue
    const key = levelKey(index)
    if (!key) continue
    const earned = Math.min(3, count(local.stars[index]))
    if (earned <= (saved.get(key) ?? -1)) continue
    levels.push({ key, stars: earned, best_wpm: 0 })
  }
  return levels
}
