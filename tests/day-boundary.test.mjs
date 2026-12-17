import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addDays,
  dayBoundarySummary,
  dayKeyToDate,
  dayLabel,
  durationLabel,
  isValidDayKey,
  localDayKey,
  nextLocalMidnight,
  nextUtcMidnight,
  utcDayKey,
} from '../client/app/src/dayBoundary.ts'

test('localDayKey and utcDayKey format the same instant from different calendars', () => {
  const instant = new Date(Date.UTC(2026, 11, 17, 23, 30, 0))
  assert.equal(utcDayKey(instant), '2026-12-17')
  assert.equal(localDayKey(instant), `${instant.getFullYear()}-${String(instant.getMonth() + 1).padStart(2, '0')}-${String(instant.getDate()).padStart(2, '0')}`)
})

test('day keys are validated and normalized', () => {
  assert.equal(isValidDayKey('2026-12-17'), true)
  assert.equal(isValidDayKey('2026-02-30'), false)
  assert.equal(isValidDayKey('2026-13-01'), false)
  assert.equal(isValidDayKey('17-12-2026'), false)
  assert.equal(isValidDayKey(20261217), false)
  assert.equal(dayKeyToDate('bad'), null)
  assert.equal(dayKeyToDate('2026-12-17').toISOString(), '2026-12-17T00:00:00.000Z')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
  assert.equal(addDays('bad', 1), 'bad')
  assert.equal(dayLabel('2026-12-17'), 'Dec 17')
  assert.equal(dayLabel('2026-13-01'), '2026-13-01')
})

test('reset boundaries use the local day and the UTC day', () => {
  const now = new Date(2026, 11, 17, 18, 57, 57)
  assert.equal(nextLocalMidnight(now).getTime(), new Date(2026, 11, 18, 0, 0, 0).getTime())
  const utcNow = new Date(Date.UTC(2026, 11, 17, 18, 57, 57))
  assert.equal(nextUtcMidnight(utcNow).toISOString(), '2026-12-18T00:00:00.000Z')
  assert.equal(nextUtcMidnight(new Date(Date.UTC(2026, 11, 31, 23, 59, 0))).toISOString(), '2027-01-01T00:00:00.000Z')
})

test('durationLabel gives compact local and UTC countdowns', () => {
  assert.equal(durationLabel(0), 'less than 1m')
  assert.equal(durationLabel(-10), 'less than 1m')
  assert.equal(durationLabel(1), '1m')
  assert.equal(durationLabel(59_000), '1m')
  assert.equal(durationLabel(60_000), '1m')
  assert.equal(durationLabel(3_600_000), '1h')
  assert.equal(durationLabel(5 * 3_600_000 + 2 * 60_000), '5h 2m')
  assert.equal(durationLabel(Number.NaN), 'less than 1m')
})

test('dayBoundarySummary reports both days and whether they match', () => {
  const now = new Date(2026, 11, 17, 18, 0, 0)
  const summary = dayBoundarySummary(now)
  assert.equal(summary.localDay, localDayKey(now))
  assert.equal(summary.utcDay, utcDayKey(now))
  assert.equal(summary.sameDay, summary.localDay === summary.utcDay)
  assert.equal(summary.localLabel, dayLabel(summary.localDay))
  assert.equal(summary.utcLabel, dayLabel(summary.utcDay))
  assert.match(summary.localResetIn, /^(\d+h( \d+m)?|\d+m|less than 1m)$/)
  assert.match(summary.utcResetIn, /^(\d+h( \d+m)?|\d+m|less than 1m)$/)
})
