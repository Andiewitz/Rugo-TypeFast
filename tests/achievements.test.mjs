import { test } from 'node:test'
import assert from 'node:assert/strict'
import { achievementSummary, achievementsFor, earnedAchievements, nextAchievement } from '../client/app/src/achievements.ts'

const fresh = { lessons: 0, completed: 0, bestWpm: 0, xp: 0, streak: 0 }

test('a fresh learner has no earned achievements and sees the first lesson next', () => {
  const all = achievementsFor(fresh)
  assert.equal(all.length, 15)
  assert.ok(all.every(achievement => !achievement.earned && achievement.percent === 0))
  assert.deepEqual(earnedAchievements(fresh), [])
  assert.equal(nextAchievement(fresh)?.id, 'first-lesson')
  assert.deepEqual(achievementSummary(fresh), { earned: 0, total: 15, next: all[0] })
})

test('achievements unlock from lessons, levels, speed, streak, and XP', () => {
  const input = { lessons: 25, completed: 10, bestWpm: 60, xp: 500, streak: 7 }
  const earned = earnedAchievements(input).map(achievement => achievement.id)
  assert.deepEqual(earned, [
    'first-lesson', 'five-lessons', 'twenty-five-lessons',
    'ten-levels', 'speed-40', 'speed-60', 'streak-3', 'streak-7', 'xp-500',
  ])
  const speed = achievementsFor(input).find(achievement => achievement.id === 'speed-80')
  assert.equal(speed?.earned, false)
  assert.equal(speed?.value, 60)
  assert.equal(speed?.progressLabel, '60 / 80 WPM')
  assert.equal(speed?.percent, 75)
})

test('nextAchievement picks the closest locked milestone', () => {
  const next = nextAchievement({ lessons: 4, completed: 0, bestWpm: 0, xp: 0, streak: 0 })
  assert.equal(next?.id, 'five-lessons')
  assert.equal(next?.percent, 80)
})

test('all achievements complete at the top of the course', () => {
  const input = { lessons: 200, completed: 65, bestWpm: 95, xp: 5000, streak: 40 }
  const summary = achievementSummary(input)
  assert.equal(summary.earned, 15)
  assert.equal(summary.next, null)
  assert.ok(achievementsFor(input).every(achievement => achievement.earned && achievement.percent === 100))
})

test('invalid totals are treated as zero and values are capped in labels', () => {
  const all = achievementsFor({ lessons: -3, completed: Number.NaN, bestWpm: -1, xp: Number.POSITIVE_INFINITY, streak: -2 })
  assert.ok(all.every(achievement => achievement.value >= 0))
  const lessons = achievementsFor({ ...fresh, lessons: 999 }).find(achievement => achievement.id === 'first-lesson')
  assert.equal(lessons?.value, 1)
  assert.equal(lessons?.progressLabel, '1 / 1 lesson')
})
