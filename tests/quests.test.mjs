import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dailyQuests, nextQuest, questSummary } from '../client/app/src/quests.ts'

test('dailyQuests starts at zero for a fresh day', () => {
  const quests = dailyQuests({ todayLessons: 0, todaySeconds: 0, todayBest: 0 })
  assert.equal(quests.length, 4)
  assert.deepEqual(quests.map(quest => quest.id), ['first-lesson', 'three-lessons', 'speed', 'focus'])
  assert.deepEqual(quests.map(quest => quest.valueLabel), ['0 / 1 lesson', '0 / 3 lessons', '0 / 40 WPM', '0 / 10 min'])
  assert.ok(quests.every(quest => !quest.done && quest.percent === 0))
  assert.deepEqual(questSummary(quests), { done: 0, total: 4, allDone: false })
  assert.equal(nextQuest(quests)?.id, 'first-lesson')
})

test('dailyQuests tracks partial progress and picks the next quest', () => {
  const quests = dailyQuests({ todayLessons: 2, todaySeconds: 125, todayBest: 42 })
  const byId = Object.fromEntries(quests.map(quest => [quest.id, quest]))
  assert.equal(byId['first-lesson'].done, true)
  assert.equal(byId['first-lesson'].percent, 100)
  assert.equal(byId['three-lessons'].done, false)
  assert.ok(Math.abs(byId['three-lessons'].percent - 200 / 3) < 0.001)
  assert.equal(byId['three-lessons'].valueLabel, '2 / 3 lessons')
  assert.equal(byId.speed.done, true)
  assert.equal(byId.speed.valueLabel, '40 / 40 WPM')
  assert.equal(byId.focus.done, false)
  assert.equal(byId.focus.valueLabel, '2 / 10 min')
  assert.equal(byId.focus.percent, 125 / 600 * 100)
  assert.deepEqual(questSummary(quests), { done: 2, total: 4, allDone: false })
  assert.equal(nextQuest(quests)?.id, 'three-lessons')
})

test('dailyQuests completes with extra progress capped at each target', () => {
  const quests = dailyQuests({ todayLessons: 9, todaySeconds: 900, todayBest: 77 })
  assert.ok(quests.every(quest => quest.done && quest.percent === 100))
  assert.deepEqual(quests.map(quest => quest.valueLabel), ['1 / 1 lesson', '3 / 3 lessons', '40 / 40 WPM', '10 / 10 min'])
  assert.deepEqual(questSummary(quests), { done: 4, total: 4, allDone: true })
  assert.equal(nextQuest(quests), null)
})

test('dailyQuests treats invalid or negative totals as zero', () => {
  const quests = dailyQuests({ todayLessons: -2, todaySeconds: Number.NaN, todayBest: -40 })
  assert.ok(quests.every(quest => !quest.done && quest.percent === 0))
  assert.deepEqual(quests.map(quest => quest.valueLabel), ['0 / 1 lesson', '0 / 3 lessons', '0 / 40 WPM', '0 / 10 min'])
})

test('quest hint gives the remaining effort without rounding away seconds', async () => {
  const { questHint } = await import('../client/app/src/quests.ts')
  assert.match(questHint({ id: 'focus' }, { todaySeconds: 412 }), /3 min 8 sec/)
  assert.match(questHint({ id: 'focus' }, { todaySeconds: 599 }), /1 sec/)
  assert.match(questHint({ id: 'three-lessons' }, { todayLessons: 2 }), /1 more lesson\./)
})
