import { accountStorage } from '../../accountStorage.ts'
import { ROUNDS_PER_LEVEL } from './rounds.ts'
import type { LessonResultData } from './useTypingLesson.ts'

import type { RetrySummary } from './aggregateRounds.ts'

export type Checkpoint = {
  savedAt?: number
  retries?: RetrySummary
  rounds: string[]
  passed: LessonResultData[]
}

function validResult(result: LessonResultData) {
  return result?.passed === true &&
    [result.seconds, result.wpm, result.accuracy, result.correctChars, result.attempts,
      result.mistakeCount, result.correctAttempts].every(n => Number.isFinite(n) && n >= 0) &&
    result.attempts > 0 && result.correctAttempts <= result.attempts &&
    result.mistakes && typeof result.mistakes === 'object' &&
    Object.values(result.mistakes).every(n => Number.isSafeInteger(n) && n >= 0) &&
    Array.isArray(result.samples) && result.samples.every(s => Number.isFinite(s?.seconds) && Number.isFinite(s?.wpm))
}

// Keep the actual drill order, even if a later course request returns fresh text.
// Only a full run may enter the normal completion queue.
export function checkpointStore(userId: string, edition: string, level: number, device?: Storage) {
  const storage = accountStorage(userId, device)
  const key = `rugo-run-v1:${edition}:${level}`
  return {
    read(): Checkpoint | null {
      try {
        const raw = storage.getItem(key)
        if (!raw) return null
        const data = JSON.parse(raw) as Checkpoint
        if (!Array.isArray(data.rounds) || data.rounds.length !== ROUNDS_PER_LEVEL ||
          !data.rounds.every(text => typeof text === 'string' && text.length > 0) ||
          !Array.isArray(data.passed) || data.passed.length >= ROUNDS_PER_LEVEL ||
          !data.passed.every(validResult)) return null
        if (data.retries) {
          const { count, seconds, mistakes } = data.retries
          if (!Number.isSafeInteger(count) || count < 0 || !Number.isFinite(seconds) || seconds < 0 ||
            !mistakes || typeof mistakes !== 'object' || !Object.values(mistakes).every(n => Number.isSafeInteger(n) && n >= 0)) return null
        }
        return data
      } catch {
        return null
      }
    },
    save(data: Checkpoint) {
      try {
        const serialized = JSON.stringify(data)
        storage.setItem(key, serialized)
        return storage.getItem(key) === serialized
      } catch {
        return false
      }
    },
    clear() {
      try {
        storage.removeItem(key)
        return true
      } catch {
        return false
      }
    },
  }
}
