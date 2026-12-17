import { roundBanks, ROUNDS_PER_LEVEL } from './rounds.ts'

/**
 * A per-key error model built from finished typing attempts.
 *
 * `attempts` counts how often a key was expected in the exercise text.
 * `errors` counts how often the learner mistyped that expected key. Counts
 * are raw: a position retyped after a mistake adds another error, so a key
 * can carry more errors than expected occurrences. The smoothed score
 * `(errors + 1) / (attempts + 2)` keeps a key with one lucky miss from
 * outranking one with steady misses, and keeps an unseen key at 0.5.
 */
export type KeyStat = { attempts: number; errors: number }
export type KeyModel = Record<string, KeyStat>
export type WeakKey = { key: string; attempts: number; errors: number; errorRate: number }

/** A key needs this many expected occurrences before it can be called weak. */
export const MIN_ATTEMPTS = 3

const MAX_COUNT = 1_000_000

function cleanCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return Math.min(MAX_COUNT, Math.floor(value))
}

/** Keep stored data usable: one character keys with finite non-negative counts. */
export function sanitizeKeyModel(value: unknown): KeyModel {
  const model: KeyModel = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return model
  for (const [key, stat] of Object.entries(value as Record<string, unknown>)) {
    if (key.length !== 1) continue
    if (!stat || typeof stat !== 'object') continue
    const { attempts, errors } = stat as { attempts?: unknown; errors?: unknown }
    const cleanAttempts = cleanCount(attempts)
    const cleanErrors = cleanCount(errors)
    if (cleanAttempts === null || cleanErrors === null) continue
    if (cleanAttempts === 0 && cleanErrors === 0) continue
    model[key] = { attempts: cleanAttempts, errors: cleanErrors }
  }
  return model
}

/**
 * Fold one finished attempt into the model without changing the input.
 * `mistakes` is the per-expected-key mistake count from the lesson result.
 */
export function recordAttempt(model: KeyModel, text: string, mistakes: Record<string, number>): KeyModel {
  const next: KeyModel = {}
  for (const [key, stat] of Object.entries(model)) next[key] = { ...stat }
  for (const [key, count] of Object.entries(mistakes)) {
    const errors = cleanCount(count)
    if (errors === null || errors === 0) continue
    const current = next[key] || { attempts: 0, errors: 0 }
    next[key] = { attempts: current.attempts, errors: Math.min(MAX_COUNT, current.errors + errors) }
  }
  for (const char of text) {
    const current = next[char] || { attempts: 0, errors: 0 }
    next[char] = { attempts: Math.min(MAX_COUNT, current.attempts + 1), errors: current.errors }
  }
  return next
}

function smoothedErrorRate(stat: KeyStat): number {
  return (stat.errors + 1) / (stat.attempts + 2)
}

/** Healthy keys ranked by smoothed error rate, highest first. */
export function weakestKeys(model: KeyModel, limit = 5, minAttempts = MIN_ATTEMPTS): WeakKey[] {
  if (limit <= 0) return []
  return Object.entries(model)
    .filter(([, stat]) => stat.attempts >= minAttempts)
    .map(([key, stat]) => ({
      key,
      attempts: stat.attempts,
      errors: stat.errors,
      errorRate: stat.attempts > 0 ? stat.errors / stat.attempts : 0,
    }))
    .sort((a, b) => {
      const difference = smoothedErrorRate(b) - smoothedErrorRate(a)
      if (difference !== 0) return difference
      if (b.errors !== a.errors) return b.errors - a.errors
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
    })
    .slice(0, limit)
}

type Candidate = { text: string; group: string }

// Every authored snippet across the course is a candidate drill. Each keeps
// its chapter-level group so one level cannot fill the whole session.
function candidatePool(): Candidate[] {
  const seen = new Set<string>()
  const pool: Candidate[] = []
  for (const [chapter, levels] of Object.entries(roundBanks)) {
    levels.forEach((bank, levelIndex) => {
      for (const text of bank) {
        if (!text || text.length > 120 || seen.has(text)) continue
        seen.add(text)
        pool.push({ text, group: `${chapter}:${levelIndex}` })
      }
    })
  }
  return pool
}

const pool = candidatePool()

function shuffled<T>(values: readonly T[], random: () => number): T[] {
  const result = [...values]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

// Weighted coverage per character, scaled by the square root of the length
// so a long paragraph does not win just for being long.
function snippetScore(text: string, weights: Map<string, number>): number {
  let total = 0
  for (const char of text) total += weights.get(char) ?? 0
  return total / Math.sqrt(text.length)
}

/**
 * Pick a session of practice rounds that pack the learner's weakest keys.
 *
 * With no key data yet, returns a shuffled general mix from the whole course.
 * With data, snippets are ranked by weighted coverage of weak keys and picked
 * with a soft cap of two per chapter-level so the session stays varied.
 * `random` is injectable so tests can use a seeded generator.
 */
export function adaptiveRounds(model: KeyModel, random: () => number = Math.random, count: number = ROUNDS_PER_LEVEL): string[] {
  if (count <= 0) return []
  const candidates = shuffled(pool, random)
  const weights = new Map<string, number>()
  for (const { key } of weakestKeys(model, Number.MAX_SAFE_INTEGER)) {
    weights.set(key, smoothedErrorRate(model[key]))
  }
  if (weights.size === 0) return candidates.slice(0, count).map(candidate => candidate.text)

  const scored = candidates
    .map((candidate, order) => ({ ...candidate, order, score: snippetScore(candidate.text, weights) }))
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.order - b.order))

  const picked: Candidate[] = []
  const perGroup = new Map<string, number>()
  for (const candidate of scored) {
    if (picked.length >= count) break
    const used = perGroup.get(candidate.group) ?? 0
    if (used >= 2) continue
    perGroup.set(candidate.group, used + 1)
    picked.push(candidate)
  }
  if (picked.length < count) {
    const chosen = new Set(picked.map(candidate => candidate.text))
    for (const candidate of scored) {
      if (picked.length >= count) break
      if (chosen.has(candidate.text)) continue
      chosen.add(candidate.text)
      picked.push(candidate)
    }
  }
  return picked.map(candidate => candidate.text)
}
