import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { sanitizeArchivedCourse, sanitizeCompleted, sanitizeUnearnedLevels } from '../client/app/src/courseProgress.ts'

test('a malformed completion count falls back to zero', () => {
  assert.equal(sanitizeCompleted('seven', 65), 0)
  assert.equal(sanitizeCompleted(Number.NaN, 65), 0)
  assert.equal(sanitizeCompleted(-2, 65), 0)
})

test('completion counts stay inside the course', () => {
  assert.equal(sanitizeCompleted(12.9, 65), 12)
  assert.equal(sanitizeCompleted(999, 65), 65)
})

test('unearned levels are filtered to real level indexes', () => {
  assert.deepEqual(sanitizeUnearnedLevels('oops', 65), [])
  assert.deepEqual(sanitizeUnearnedLevels([3, '4', -1, 70, 4.5, 4], 65), [3, 4])
})

test('a malformed archived course is dropped', () => {
  assert.equal(sanitizeArchivedCourse(null), undefined)
  assert.equal(sanitizeArchivedCourse({}), undefined)
  assert.equal(sanitizeArchivedCourse({ completed: '3' }), undefined)
  assert.equal(sanitizeArchivedCourse([]), undefined)
})

test('archived courses keep their unlocks and valid ratings', () => {
  assert.deepEqual(
    sanitizeArchivedCourse({ completed: 6, stars: [3, 9, 'x', -1, 2] }),
    { completed: 6, stars: [3, 0, 0, 0, 2] },
  )
  assert.deepEqual(sanitizeArchivedCourse({ completed: -4 }), { completed: 0, stars: [] })
})
