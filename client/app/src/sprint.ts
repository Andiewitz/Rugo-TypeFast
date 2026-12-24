import { calculateWpm } from './components/lesson/scoring.ts'

export const SPRINT_SECONDS = 60
export const SPRINT_TEXTS = [
  'the quick brown fox jumps over the lazy dog while the sun sets behind the quiet hills',
  'keep your hands on the home row and let your fingers find a steady rhythm',
  'small steps every day build speed and accuracy one lesson at a time',
]

export type SprintResult = {
  wpm: number
  accuracy: number
  correctChars: number
  typedChars: number
  seconds: number
  text: string
}

export function sprintText(index: number): string {
  const safe = Number.isFinite(index) ? Math.abs(Math.floor(index)) : 0
  return SPRINT_TEXTS[safe % SPRINT_TEXTS.length]
}

export function sprintStats(text: string, input: string, elapsedMs: number): SprintResult {
  const typed = input.slice(0, text.length)
  let correct = 0
  for (let i = 0; i < typed.length; i++) if (typed[i] === text[i]) correct += 1
  const seconds = Math.max(0, elapsedMs) / 1000
  return {
    wpm: calculateWpm(correct, elapsedMs),
    accuracy: typed.length > 0 ? Math.floor(correct / typed.length * 100) : 0,
    correctChars: correct,
    typedChars: typed.length,
    seconds,
    text,
  }
}

export function sprintRemainingMs(startedAt: number | null, nowMs: number, durationMs: number = SPRINT_SECONDS * 1000): number {
  if (startedAt === null) return durationMs
  return Math.max(0, durationMs - (nowMs - startedAt))
}

export function sprintFinished(startedAt: number | null, nowMs: number, durationMs: number = SPRINT_SECONDS * 1000): boolean {
  return startedAt !== null && sprintRemainingMs(startedAt, nowMs, durationMs) <= 0
}

export function sprintBestKey(userId?: string): string {
  return `rugo-sprint-best-${userId || 'guest'}`
}

export function readSprintBest(userId?: string, storage: { getItem: (key: string) => string | null } | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined): number {
  if (!storage) return 0
  try {
    const value = Number(storage.getItem(sprintBestKey(userId)))
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
  } catch {
    return 0
  }
}

export function writeSprintBest(wpm: number, userId?: string, storage: { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void } | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined): boolean {
  if (!storage) return false
  const clean = Number.isFinite(wpm) ? Math.max(0, Math.floor(wpm)) : 0
  try {
    const current = readSprintBest(userId, storage)
    if (clean <= current) return true
    storage.setItem(sprintBestKey(userId), String(clean))
    return true
  } catch {
    return false
  }
}

/** Give the next passage a lookahead while keeping earlier input for scoring. */
export function sprintWindow(first: number, typed: number) {
  let text = sprintText(first)
  let start = 0
  let index = first
  const cursor = Number.isFinite(typed) ? Math.max(0, typed) : 0
  while (cursor > text.length) {
    start = text.length + 1
    text += ' ' + sprintText(++index)
  }
  const end = text.length
  text += ' ' + sprintText(index + 1)
  const visibleEnd = cursor >= end - 20 ? text.indexOf(' ', end + 23) : end
  return { text, start, visible: text.slice(start, visibleEnd < 0 ? text.length : visibleEnd) }
}
