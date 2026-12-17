import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ONBOARDING_KEY,
  PLACEMENT_TEXT,
  clearOnboarding,
  defaultOnboardingState,
  goalMinutes,
  placementFromSample,
  placementFromWpm,
  readOnboarding,
  shouldShowOnboarding,
  writeOnboarding,
} from '../client/app/src/onboarding.ts'

function memoryStorage() {
  const state = new Map()
  return {
    storage: {
      getItem: key => (state.has(key) ? state.get(key) : null),
      setItem: (key, value) => { state.set(key, String(value)) },
      removeItem: key => { state.delete(key) },
    },
    state,
  }
}

test('onboarding state round-trips and tolerates bad storage', () => {
  const { storage } = memoryStorage()
  assert.equal(readOnboarding(storage), null)
  const state = { ...defaultOnboardingState(), completed: true, goal: 'serious', experience: 'some', placementWpm: 38, recommendedIndex: 10, completedAt: '2026-12-17T10:00:00.000Z' }
  assert.equal(writeOnboarding(state, storage), true)
  assert.deepEqual(readOnboarding(storage), state)
  storage.setItem(ONBOARDING_KEY, '{bad json')
  assert.equal(readOnboarding(storage), null)
  storage.setItem(ONBOARDING_KEY, JSON.stringify({ version: 1, completed: true, goal: 'nope', experience: 'nope', recommendedIndex: 999 }))
  const cleaned = readOnboarding(storage)
  assert.equal(cleaned.goal, 'steady')
  assert.equal(cleaned.experience, 'new')
  assert.equal(cleaned.recommendedIndex, 64)
  clearOnboarding(storage)
  assert.equal(readOnboarding(storage), null)
})

test('onboarding shows only for a learner with no lessons and no completed onboarding', () => {
  assert.equal(shouldShowOnboarding({ completed: 0, lessons: 0 }, null), true)
  assert.equal(shouldShowOnboarding({ completed: 0, lessons: 0 }, { ...defaultOnboardingState(), completed: true }), false)
  assert.equal(shouldShowOnboarding({ completed: 1, lessons: 0 }, null), false)
  assert.equal(shouldShowOnboarding({ completed: 0, lessons: 1 }, null), false)
})

test('placementFromWpm recommends a chapter from speed and experience', () => {
  assert.equal(placementFromWpm(0, 'new').recommendedIndex, 0)
  assert.equal(placementFromWpm(0, 'some').recommendedIndex, 0)
  assert.equal(placementFromWpm(0, 'confident').recommendedIndex, 10)
  assert.equal(placementFromWpm(30, 'some').recommendedIndex, 10)
  assert.equal(placementFromWpm(40, 'some').recommendedIndex, 15)
  assert.equal(placementFromWpm(50, 'some').recommendedIndex, 20)
  assert.equal(placementFromWpm(70, 'confident').recommendedIndex, 25)
  assert.equal(placementFromWpm(70, 'new').recommendedIndex, 5)
  const result = placementFromWpm(38, 'some', 96)
  assert.equal(result.wpm, 38)
  assert.equal(result.accuracy, 96)
  assert.equal(result.recommendedChapter, 3)
  assert.match(result.label, /^Chapter 4 · /)
  assert.match(result.reason, /both hands|longer sentences|review/)
})

test('placementFromSample scores correct characters and accuracy', () => {
  const perfect = placementFromSample(PLACEMENT_TEXT, 30_000, 'some')
  assert.equal(perfect.accuracy, 100)
  assert.equal(perfect.wpm, Math.round((PLACEMENT_TEXT.length / 5) / 0.5))
  const partial = placementFromSample('the quick', 10_000, 'new')
  assert.equal(partial.accuracy, 100)
  assert.equal(partial.wpm, Math.round((9 / 5) / (10_000 / 60_000)))
  const wrong = placementFromSample('xxx', 10_000, 'some')
  assert.equal(wrong.accuracy, 0)
  assert.equal(wrong.wpm, 0)
  assert.equal(placementFromSample('', 0, 'new').accuracy, 0)
})

test('goalMinutes maps the three onboarding goals', () => {
  assert.equal(goalMinutes('casual'), 5)
  assert.equal(goalMinutes('steady'), 10)
  assert.equal(goalMinutes('serious'), 15)
})
