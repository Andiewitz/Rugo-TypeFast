import { calculateWpm } from './components/lesson/scoring.ts'

export const CUSTOM_TEXT_MIN = 20
export const CUSTOM_TEXT_MAX = 600
export const CUSTOM_SAMPLE_TEXT = 'The quiet river runs past the old mill while birds sing in the tall trees.'

export type CustomTextCheck = { ok: true; text: string } | { ok: false; error: string }

export type CustomPracticeResult = {
  wpm: number
  accuracy: number
  correctChars: number
  typedChars: number
  seconds: number
  done: boolean
}

/** Normalize line endings without changing indentation or trailing whitespace. */
export function normalizeCustomText(value: string): string {
  return value.replace(/\r\n?/g, '\n')
}

export function validateCustomText(value: string): CustomTextCheck {
  const text = normalizeCustomText(value)
  if (!text.trim()) return { ok: false, error: 'Enter some text to practice.' }
  if (text.length < CUSTOM_TEXT_MIN) return { ok: false, error: `Add at least ${CUSTOM_TEXT_MIN} characters.` }
  if (text.length > CUSTOM_TEXT_MAX) return { ok: false, error: `Limit custom text to ${CUSTOM_TEXT_MAX} characters.` }
  return { ok: true, text }
}

export function customPracticeStats(text: string, input: string, elapsedMs: number): CustomPracticeResult {
  const typed = input.slice(0, text.length)
  let correct = 0
  for (let i = 0; i < typed.length; i++) if (typed[i] === text[i]) correct += 1
  return {
    wpm: calculateWpm(correct, elapsedMs),
    accuracy: typed.length > 0 ? Math.floor(correct / typed.length * 100) : 0,
    correctChars: correct,
    typedChars: typed.length,
    seconds: Math.max(0, elapsedMs) / 1000,
    done: typed.length >= text.length,
  }
}
