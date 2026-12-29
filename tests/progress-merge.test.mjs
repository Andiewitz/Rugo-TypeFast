import { test } from 'node:test'
import assert from 'node:assert/strict'
import { levelIndex, levelKey, progressToImport } from '../client/app/src/progressMerge.ts'
import { lessons } from '../client/app/src/curriculum.ts'

const initialProgress = () => ({ completed: 0, stars: [], courseVersion: 4, unearnedLevels: [], xp: 0, bestWpm: 0, lessons: 0, seconds: 0, dates: [], today: '2026-11-30', todayLessons: 0, todaySeconds: 0, todayBest: 0 })

test('level keys map both ways for the whole course', () => {
  lessons.forEach((lesson, index) => {
    const key = levelKey(index)
    assert.equal(key, `c${lesson.chapterIndex + 1}l${lesson.levelIndex + 1}`)
    assert.equal(levelIndex(key), index)
  })
})

test('unknown keys are ignored instead of guessed', () => {
  assert.equal(levelIndex('nope'), -1)
  assert.equal(levelIndex('c99l99'), -1)
  assert.equal(levelKey(-1), null)
  assert.equal(levelKey(lessons.length), null)
})

test('signing in uploads local clears the server does not have', () => {
  const local = { ...initialProgress(), completed: 3, stars: [3, 1, 0] }
  const upload = progressToImport(local, {
    levels: [
      { key: 'c1l1', stars: 2, best_wpm: 30, clears: 1, seconds: 10 },
      { key: 'c1l3', stars: 1, best_wpm: 20, clears: 1, seconds: 10 },
    ],
  })

  assert.deepEqual(upload, [
    { key: 'c1l1', stars: 3, best_wpm: 0 },
    { key: 'c1l2', stars: 1, best_wpm: 0 },
  ])
})

test('an empty account imports every cleared level', () => {
  const local = { ...initialProgress(), completed: 2, stars: [2] }
  const upload = progressToImport(local, { levels: [] })
  assert.deepEqual(upload, [
    { key: 'c1l1', stars: 2, best_wpm: 0 },
    { key: 'c1l2', stars: 0, best_wpm: 0 },
  ])
})

test('a skipped level is never imported, but an earned zero-star clear is', () => {
  const local = { ...initialProgress(), completed: 4, stars: [3, 0, 2, 0], unearnedLevels: [0, 1] }
  assert.deepEqual(progressToImport(local, null), [
    { key: 'c1l3', stars: 2, best_wpm: 0 },
    { key: 'c1l4', stars: 0, best_wpm: 0 },
  ])
})

test('nothing is uploaded when the server already has better stars', () => {
  const local = { ...initialProgress(), completed: 1, stars: [1] }
  const server = { levels: [{ key: 'c1l1', stars: 3, best_wpm: 40, clears: 2, seconds: 60 }] }
  assert.deepEqual(progressToImport(local, server), [])
  assert.deepEqual(progressToImport(initialProgress(), null), [])
})

