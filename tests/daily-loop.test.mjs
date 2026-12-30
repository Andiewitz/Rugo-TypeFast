import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dailyLoopSummary } from '../client/app/src/dailyLoop.ts'
import { addDays, utcDayKey } from '../client/app/src/dayBoundary.ts'

function progress(overrides = {}) {
  const now = new Date('2026-12-17T10:00:00Z')
  const today = utcDayKey(now)
  return {
    completed: 1, stars: [3], courseVersion: 4, unearnedLevels: [],
    xp: 20, bestWpm: 42, lessons: 1, seconds: 60, dates: [today], today,
    todayLessons: 1, todaySeconds: 60, todayBest: 42,
    ...overrides,
  }
}

test('dailyLoopSummary reports streak, quests, and league after a lesson', () => {
  const now = new Date('2026-12-17T10:00:00Z')
  const today = utcDayKey(now)
  const summary = dailyLoopSummary(progress({ dates: [addDays(today, -1), today] }), { rank: 4, optedIn: true, lessons: 1 }, now)
  assert.equal(summary.streak, 2)
  assert.equal(summary.streakAtRisk, false)
  assert.equal(summary.todayLessons, 1)
  assert.equal(summary.questsDone, 2)
  assert.equal(summary.questsTotal, 4)
  assert.equal(summary.nextQuestTitle, 'Daily hat trick')
  assert.equal(summary.leagueRank, 4)
  assert.match(summary.leagueMessage, /#4/)
  assert.match(summary.headline, /Next quest/)
})

test('dailyLoopSummary explains league states without a league payload', () => {
  const now = new Date('2026-12-17T10:00:00Z')
  const noLeague = dailyLoopSummary(progress(), null, now)
  assert.equal(noLeague.leagueRank, null)
  assert.match(noLeague.leagueMessage, /Open the league/)
  const optedOut = dailyLoopSummary(progress(), { rank: 0, optedIn: false, lessons: 1 }, now)
  assert.match(optedOut.leagueMessage, /Profile settings/)
  const pendingRank = dailyLoopSummary(progress(), { rank: 0, optedIn: true, lessons: 0 }, now)
  assert.match(pendingRank.leagueMessage, /Your rank will appear/)
  const unranked = dailyLoopSummary(progress({ todayLessons: 0 }), { rank: 0, optedIn: true, lessons: 0 }, now)
  assert.match(unranked.leagueMessage, /enter the standings/)
})

test('dailyLoopSummary celebrates all quests and handles a fresh day', () => {
  const now = new Date('2026-12-17T10:00:00Z')
  const done = dailyLoopSummary(progress({ todayLessons: 3, todaySeconds: 600, todayBest: 45 }), { rank: 1, optedIn: true, lessons: 3 }, now)
  assert.equal(done.allQuestsDone, true)
  assert.equal(done.questsDone, 4)
  assert.equal(done.nextQuestTitle, null)
  assert.match(done.headline, /All daily quests done/)
  const fresh = dailyLoopSummary(progress({ dates: [], todayLessons: 0, todaySeconds: 0, todayBest: 0 }), null, now)
  assert.equal(fresh.streak, 0)
  assert.equal(fresh.questsDone, 0)
})

test('an unconfirmed result cannot show an older rank', () => {
  for (const state of ['saving', 'pending']) {
    const summary = dailyLoopSummary({ dates: [], todayLessons: 1, todayBest: 12, todaySeconds: 10 },
      { rank: 3, optedIn: true, lessons: 1 }, new Date(), state)
    assert.equal(summary.leagueRank, null)
    assert.match(summary.leagueMessage, /Saving|sync/)
  }
})

test('results only celebrate new quests after sync, including across the daily reset', () => {
  const before = progress({ todayLessons: 2 })
  const after = progress({ todayLessons: 3, todaySeconds: 600 })
  const league = { optedIn: true, lessons: 3, rank: 4, movement: 'Up 2 places' }
  const summary = dailyLoopSummary(after, league, new Date(), 'confirmed', before)
  assert.deepEqual(summary.newQuests, ['Daily hat trick', 'Focus time'])
  assert.equal(summary.movement, 'Up 2 places')
  assert.deepEqual(dailyLoopSummary(after, league, new Date(), 'saving', before).newQuests, [])
  assert.deepEqual(dailyLoopSummary(after, league, new Date(), 'confirmed', after).newQuests, [])
  assert.equal(dailyLoopSummary(after, league, new Date(), 'confirmed', { ...before, today: '2026-12-16' }).newQuests.length, 4)
})

test('midnight clears an old rank while the new standings are loading', () => {
  const yesterday = { day: '2026-12-17', rank: 1, optedIn: true, lessons: 4, movement: 'In the lead' }
  const summary = dailyLoopSummary(progress({ today: '2026-12-18', todayLessons: 0 }), yesterday)
  assert.equal(summary.leagueRank, null)
  assert.equal(summary.movement, '')
})

test('unconfirmed results never promise a safe streak or rank', () => {
  for (const state of ['saving','pending','rejected','unauthorized']) {
    const result = dailyLoopSummary(progress(), { rank:1, optedIn:true, lessons:1 }, new Date(), state)
    assert.equal(result.leagueRank, null)
    assert.match(result.streakMessage, /awaiting confirmation/)
  }
})

test('a slow or refused standing leaves the lesson confirmed', () => {
  for (const standing of ['checking', 'unavailable']) {
    const result = dailyLoopSummary(progress(), standing)
    assert.equal(result.sync, 'confirmed')
    assert.equal(result.leagueRank, null)
    assert.equal(result.movement, '')
    assert.match(result.leagueMessage, /Lesson saved/)
    const pending = dailyLoopSummary(progress(), standing, new Date(), 'saving')
    assert.doesNotMatch(pending.leagueMessage, /Lesson saved/)
  }
  assert.doesNotMatch(dailyLoopSummary(progress()).leagueMessage, /Lesson saved/)
})
