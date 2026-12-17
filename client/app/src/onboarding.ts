import { lessons } from './curriculum.ts'
import { calculateWpm } from './components/lesson/scoring.ts'

export type OnboardingGoal = 'casual' | 'steady' | 'serious'
export type OnboardingExperience = 'new' | 'some' | 'confident'

export type OnboardingState = {
  version: 1
  completed: boolean
  goal: OnboardingGoal
  experience: OnboardingExperience
  placementWpm: number | null
  recommendedIndex: number
  completedAt?: string
}

export type PlacementResult = {
  wpm: number
  accuracy: number
  recommendedIndex: number
  recommendedChapter: number
  recommendedName: string
  label: string
  reason: string
}

export const ONBOARDING_KEY = 'rugo-onboarding-v1'
export const PLACEMENT_TEXT = 'the quick brown fox jumps over the lazy dog'

const GOAL_MINUTES: Record<OnboardingGoal, number> = { casual: 5, steady: 10, serious: 15 }

function safe(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0
}

export function goalMinutes(goal: OnboardingGoal): number {
  return GOAL_MINUTES[goal]
}

export function defaultOnboardingState(): OnboardingState {
  return { version: 1, completed: false, goal: 'steady', experience: 'new', placementWpm: null, recommendedIndex: 0 }
}

function validState(value: unknown): OnboardingState | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<OnboardingState>
  if (raw.version !== 1 || typeof raw.completed !== 'boolean') return null
  const goal: OnboardingGoal = raw.goal === 'casual' || raw.goal === 'serious' ? raw.goal : 'steady'
  const experience: OnboardingExperience = raw.experience === 'some' || raw.experience === 'confident' ? raw.experience : 'new'
  const recommendedIndex = typeof raw.recommendedIndex === 'number' && Number.isInteger(raw.recommendedIndex)
    ? Math.min(lessons.length - 1, Math.max(0, raw.recommendedIndex))
    : 0
  return {
    version: 1,
    completed: raw.completed,
    goal,
    experience,
    placementWpm: typeof raw.placementWpm === 'number' && Number.isFinite(raw.placementWpm) ? Math.max(0, Math.round(raw.placementWpm)) : null,
    recommendedIndex,
    completedAt: typeof raw.completedAt === 'string' ? raw.completedAt : undefined,
  }
}

export function readOnboarding(storage: { getItem: (key: string) => string | null } | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined): OnboardingState | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(ONBOARDING_KEY)
    return raw ? validState(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

export function writeOnboarding(state: OnboardingState, storage: { setItem: (key: string, value: string) => void } | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined): boolean {
  if (!storage) return false
  try {
    storage.setItem(ONBOARDING_KEY, JSON.stringify(state))
    return true
  } catch {
    return false
  }
}

export function clearOnboarding(storage: { removeItem: (key: string) => void } | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined): void {
  if (!storage) return
  try {
    storage.removeItem(ONBOARDING_KEY)
  } catch {
    // Storage is optional.
  }
}

/** Show onboarding only for a learner with no lessons and no completed onboarding. */
export function shouldShowOnboarding(progress: { completed: number; lessons: number }, state: OnboardingState | null): boolean {
  return progress.completed === 0 && progress.lessons === 0 && !state?.completed
}

/** Recommend a chapter start from a WPM estimate and self-reported experience. */
export function placementFromWpm(wpm: number, experience: OnboardingExperience, accuracy = 0): PlacementResult {
  const cleanWpm = Math.round(safe(wpm))
  let chapter = 0
  if (cleanWpm >= 60) chapter = 5
  else if (cleanWpm >= 45) chapter = 4
  else if (cleanWpm >= 35) chapter = 3
  else if (cleanWpm >= 25) chapter = 2
  else if (cleanWpm >= 15) chapter = 1
  if (experience === 'new') chapter = Math.min(chapter, 1)
  if (experience === 'confident') chapter = Math.max(chapter, 2)
  const recommendedIndex = Math.min(lessons.length - 1, chapter * 5)
  const recommendedChapter = Math.floor(recommendedIndex / 5)
  const recommendedName = lessons[recommendedIndex].name
  const reason = experience === 'new'
    ? 'We will start with the home row and build from there.'
    : cleanWpm >= 45
      ? 'Your speed is strong, so we will start with longer sentences and punctuation.'
      : cleanWpm >= 25
        ? 'You know the basics, so we will start where both hands work together.'
        : 'A short review will make the rest of the path easier.'
  return {
    wpm: cleanWpm,
    accuracy: Math.round(Math.min(100, safe(accuracy))),
    recommendedIndex,
    recommendedChapter,
    recommendedName,
    label: `Chapter ${recommendedChapter + 1} · ${recommendedName}`,
    reason,
  }
}

/** Score the short placement sample and recommend a starting level. */
export function placementFromSample(input: string, elapsedMs: number, experience: OnboardingExperience): PlacementResult {
  const typed = input.slice(0, PLACEMENT_TEXT.length)
  let correct = 0
  for (let i = 0; i < typed.length; i++) if (typed[i] === PLACEMENT_TEXT[i]) correct += 1
  const wpm = calculateWpm(correct, elapsedMs)
  const accuracy = typed.length > 0 ? Math.floor(correct / typed.length * 100) : 0
  return placementFromWpm(wpm, experience, accuracy)
}
