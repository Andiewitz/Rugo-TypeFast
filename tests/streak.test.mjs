import { test } from 'node:test'
import assert from 'node:assert/strict'
import { currentStreak, longestStreak, streakSummary } from '../client/app/src/streak.ts'
import { addDays, localDayKey } from '../client/app/src/dayBoundary.ts'

const now = new Date(2026, 11, 17, 10, 0, 0)
const today = localDayKey(now)

test('currentStreak counts today and consecutive prior days', () => {
  const dates = [addDays(today, -2), addDays(today, -1), today]
  assert.equal(currentStreak(dates, now), 3)
})

test('currentStreak still shows yesterday when today is not done', () => {
  const dates = [addDays(today, -2), addDays(today, -1)]
  assert.equal(currentStreak(dates, now), 2)
})

test('currentStreak breaks when a day is missing and ignores bad dates', () => {
  const dates = [addDays(today, -4), addDays(today, -3), addDays(today, -1), 'not-a-day', today]
  assert.equal(currentStreak(dates, now), 2)
  assert.equal(currentStreak([], now), 0)
})

test('longestStreak finds the best run across history', () => {
  const dates = [
    addDays(today, -10), addDays(today, -9), addDays(today, -8),
    addDays(today, -3), addDays(today, -2), addDays(today, -1), today,
  ]
  assert.equal(longestStreak(dates), 4)
  assert.equal(longestStreak([]), 0)
})

test('streakSummary flags an at-risk streak and gives local-day time left', () => {
  const nowEvening = new Date(2026, 11, 17, 20, 0, 0)
  const summary = streakSummary([addDays(today, -2), addDays(today, -1)], nowEvening)
  assert.equal(summary.current, 2)
  assert.equal(summary.longest, 2)
  assert.equal(summary.todayDone, false)
  assert.equal(summary.atRisk, true)
  assert.equal(summary.hoursLeftLabel, '4h')
  assert.match(summary.message, /Practice today to keep your 2-day streak/)
})

test('streakSummary marks today done and handles a fresh learner', () => {
  const done = streakSummary([today], now)
  assert.equal(done.current, 1)
  assert.equal(done.todayDone, true)
  assert.equal(done.atRisk, false)
  assert.match(done.message, /streak is safe/)
  const fresh = streakSummary([], now)
  assert.equal(fresh.current, 0)
  assert.equal(fresh.atRisk, false)
  assert.match(fresh.message, /start a streak/)
})
