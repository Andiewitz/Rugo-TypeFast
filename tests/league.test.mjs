import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countdownLabel, leagueDayLabel, millisecondsUntilReset, parseDailyLeague } from '../client/app/src/league.ts'

const entry = {
  rank: 1,
  handle: 'alice_1',
  display_name: 'Alice',
  avatar_url: 'https://example.com/alice.png',
  lessons: 4,
  xp: 40,
  best_wpm: 62,
}

const payload = {
  day: '2026-12-17',
  resets_at: '2026-12-18T00:00:00Z',
  entries: [entry],
  me: {
    opted_in: true,
    rank: 1,
    handle: 'alice_1',
    display_name: 'Alice',
    avatar_url: '',
    lessons: 4,
    xp: 40,
    best_wpm: 62,
  },
}

test('parseDailyLeague accepts the daily league payload', () => {
  const parsed = parseDailyLeague(payload)
  assert.ok(parsed)
  assert.equal(parsed.day, '2026-12-17')
  assert.equal(parsed.resets_at, '2026-12-18T00:00:00Z')
  assert.deepEqual(parsed.entries, [entry])
  assert.equal(parsed.me.opted_in, true)
  assert.equal(parsed.me.rank, 1)
  assert.equal(parsed.me.avatar_url, '')
})

test('parseDailyLeague accepts an empty board with an opted-out learner', () => {
  const parsed = parseDailyLeague({
    ...payload,
    entries: [],
    me: { ...payload.me, opted_in: false, rank: 0, lessons: 0, xp: 0, best_wpm: 0 },
  })
  assert.ok(parsed)
  assert.deepEqual(parsed.entries, [])
  assert.equal(parsed.me.opted_in, false)
  assert.equal(parsed.me.rank, 0)
})

test('parseDailyLeague rejects malformed payloads', () => {
  const cases = [
    null,
    {},
    { ...payload, day: '17-12-2026' },
    { ...payload, resets_at: 'not-a-date' },
    { ...payload, entries: 'none' },
    { ...payload, entries: [{ ...entry, handle: 3 }] },
    { ...payload, entries: [{ ...entry, lessons: Number.NaN }] },
    { ...payload, me: { ...payload.me, opted_in: 'yes' } },
    { ...payload, me: null },
  ]
  for (const value of cases) {
    assert.equal(parseDailyLeague(value), null, JSON.stringify(value))
  }
})

test('millisecondsUntilReset clamps past and invalid dates to zero', () => {
  const reset = '2026-12-18T00:00:00Z'
  assert.equal(millisecondsUntilReset(reset, Date.parse('2026-12-17T23:59:30Z')), 30_000)
  assert.equal(millisecondsUntilReset(reset, Date.parse('2026-12-18T00:00:00Z')), 0)
  assert.equal(millisecondsUntilReset(reset, Date.parse('2026-12-18T00:01:00Z')), 0)
  assert.equal(millisecondsUntilReset('nope', Date.parse('2026-12-17T00:00:00Z')), 0)
})

test('countdownLabel shows hours, minutes, seconds, and zero states', () => {
  const reset = '2026-12-18T00:00:00Z'
  assert.equal(countdownLabel(reset, Date.parse('2026-12-17T18:57:57Z')), 'Resets in 5h 2m 3s')
  assert.equal(countdownLabel(reset, Date.parse('2026-12-17T23:59:00Z')), 'Resets in 1m 0s')
  assert.equal(countdownLabel(reset, Date.parse('2026-12-17T23:59:50Z')), 'Resets in 10s')
  assert.equal(countdownLabel(reset, Date.parse('2026-12-17T23:59:30Z')), 'Resets in 30s')
  assert.equal(countdownLabel(reset, Date.parse('2026-12-18T00:00:00Z')), 'Resetting now…')
  assert.equal(countdownLabel(reset, Date.parse('2026-12-18T00:01:00Z')), 'Resetting now…')
  assert.equal(countdownLabel('nope', 0), 'Resetting now…')
})

test('leagueDayLabel formats the UTC day and keeps invalid input', () => {
  assert.equal(leagueDayLabel('2026-12-17'), 'Dec 17')
  assert.equal(leagueDayLabel('2026-01-01'), 'Jan 1')
  assert.equal(leagueDayLabel('2026-13-01'), '2026-13-01')
  assert.equal(leagueDayLabel('today'), 'today')
})

test('targets require beating the score even for a tie and use the cutoff for deep ranks', async () => {
  const { leagueGoal } = await import('../client/app/src/league.ts')
  const me = { rank: 4, lessons: 8, opted_in: true }
  const entries = [{ rank: 3, lessons: 8 }, { rank: 20, lessons: 4 }]
  assert.match(leagueGoal({ entries, me }), /1 more lesson to pass #3/)
  assert.match(leagueGoal({ entries, me: { ...me, lessons: 1, rank: 42 } }), /4 more lessons.*#20/)
  assert.match(leagueGoal({ entries: [], me: { ...me, lessons: 0, opted_in: false } }), /public profile/)
})

test('movement compares only confirmed ranks within the same account and UTC day', async () => {
  const { observeStanding } = await import('../client/app/src/leagueMovement.ts')
  const board = (rank, day = '2026-12-17', opted_in = true) => ({ day, me: { rank, opted_in } })
  assert.equal(observeStanding('maya', board(10)).label, '')
  assert.equal(observeStanding('kai', board(7)).label, '')
  assert.equal(observeStanding('maya', board(7)).label, 'Up 3 places')
  assert.equal(observeStanding('maya', board(8)).label, 'Down 1 place')
  assert.equal(observeStanding('maya', board(0, '2026-12-18')).label, '')
  assert.equal(observeStanding('maya', board(4, '2026-12-18')).label, 'On the board!')
  assert.equal(observeStanding('kai', board(0, undefined, false)).label, '')
  assert.equal(observeStanding('kai', board(4)).label, '')
  assert.equal(observeStanding('kai', board(1)).mood, 'celebrate')
})
