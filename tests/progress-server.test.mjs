import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  applyCompletion,
  clearProgressCache,
  enqueuePending,
  flushPendingCompletions,
  progressFromSnapshot,
  readPending,
  readProgressCache,
  writeProgressCache,
} from '../client/app/src/progressServer.ts'
import { initialProgress } from '../client/app/src/progress.ts'

function memoryStorage() {
  const data = new Map()
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)) },
    removeItem: key => { data.delete(key) },
  }
}

test('snapshot decides completed, stars, xp, dates, and today', () => {
  const progress = progressFromSnapshot({
    edition_id: 'typing-v4',
    activity_days: ['2026-12-14', '2026-12-15'],
    today: { day: '2026-12-15', lessons: 2, seconds: 90, xp: 40, best_wpm: 33 },
    summary: { levels_cleared: 3, stars: 7, xp: 60, best_wpm: 41, lessons: 5, seconds: 300 },
    levels: [
      { key: 'c1l1', stars: 3, best_wpm: 40, clears: 2, seconds: 60 },
      { key: 'c1l3', stars: 2, best_wpm: 35, clears: 1, seconds: 30 },
      { key: 'bogus', stars: 3, best_wpm: 99, clears: 1, seconds: 10 },
    ],
  }, '2026-12-15')

  assert.equal(progress.completed, 3)
  assert.deepEqual(progress.stars.slice(0, 3), [3, 0, 2])
  assert.deepEqual(progress.unearnedLevels, [1])
  assert.equal(progress.xp, 60)
  assert.equal(progress.bestWpm, 41)
  assert.equal(progress.lessons, 5)
  assert.equal(progress.seconds, 300)
  assert.deepEqual(progress.dates, ['2026-12-14', '2026-12-15'])
  assert.equal(progress.todayLessons, 2)
  assert.equal(progress.todaySeconds, 90)
  assert.equal(progress.todayBest, 33)
})

test('a snapshot from another day starts today at zero', () => {
  const progress = progressFromSnapshot({
    today: { day: '2026-12-14', lessons: 9, seconds: 500, xp: 10, best_wpm: 50 },
    summary: { xp: 10 },
    levels: [],
  }, '2026-12-15')
  assert.equal(progress.todayLessons, 0)
  assert.equal(progress.todaySeconds, 0)
  assert.equal(progress.todayBest, 0)
  assert.equal(progress.completed, 0)
})

test('a missing snapshot is null, never a guess', () => {
  assert.equal(progressFromSnapshot(null), null)
  assert.equal(progressFromSnapshot({ levels: undefined }), null)
})

test('optimistic apply shows the clear now and pays first-clear XP once', () => {
  const next = applyCompletion(initialProgress(), 0, 3, 25, 42)
  assert.equal(next.completed, 1)
  assert.equal(next.stars[0], 3)
  assert.equal(next.xp, 20)
  assert.equal(next.lessons, 1)
  assert.equal(next.todayLessons, 1)
  const replay = applyCompletion(next, 0, 2, 20, 10)
  assert.equal(replay.xp, 20, 'a replay adds no XP')
  assert.equal(replay.stars[0], 3, 'a replay keeps the best stars')
})

test('two accounts keep separate caches on one device', () => {
  const storage = memoryStorage()
  const alice = { ...initialProgress(), completed: 4, xp: 80 }
  const bob = { ...initialProgress(), completed: 1, xp: 20 }
  assert.equal(writeProgressCache('alice', alice, storage), true)
  assert.equal(writeProgressCache('bob', bob, storage), true)
  assert.equal(readProgressCache('alice', storage).completed, 4)
  assert.equal(readProgressCache('bob', storage).completed, 1)
  clearProgressCache('alice', storage)
  assert.equal(readProgressCache('alice', storage), null)
  assert.equal(readProgressCache('bob', storage).completed, 1, 'clearing one account leaves the other alone')
})

test('pending completions are saved per account before the first send', () => {
  const storage = memoryStorage()
  const completion = { level_key: 'c1l1', stars: 3, wpm: 25, seconds: 42, completion_id: 'id-1' }
  enqueuePending('alice', completion, storage)
  enqueuePending('alice', completion, storage)
  assert.deepEqual(readPending('alice', storage), [completion], 'the same id is queued once')
  assert.deepEqual(readPending('bob', storage), [], 'another account sees an empty queue')
})

test('a failed send keeps the entry and a retry sends it once', async () => {
  const storage = memoryStorage()
  const completion = { level_key: 'c1l1', stars: 3, wpm: 25, seconds: 42, completion_id: 'id-9' }
  enqueuePending('alice', completion, storage)
  let attempts = 0
  const send = async () => { attempts += 1; return attempts >= 2 }

  assert.equal(await flushPendingCompletions('alice', 'token', send, storage), false, 'first flush fails and keeps the entry')
  assert.deepEqual(readPending('alice', storage), [completion])
  assert.equal(await flushPendingCompletions('alice', 'token', send, storage), true, 'retry succeeds')
  assert.deepEqual(readPending('alice', storage), [])
  assert.equal(await flushPendingCompletions('alice', 'token', send, storage), true)
  assert.equal(attempts, 2, 'an empty queue sends nothing more')
})

test('a queue stops at the first failure so order is kept', async () => {
  const storage = memoryStorage()
  const first = { level_key: 'c1l1', stars: 1, wpm: 10, seconds: 5, completion_id: 'id-a' }
  const second = { level_key: 'c1l2', stars: 1, wpm: 10, seconds: 5, completion_id: 'id-b' }
  enqueuePending('alice', first, storage)
  enqueuePending('alice', second, storage)
  const sent = []
  const done = await flushPendingCompletions('alice', 'token', async (_token, entry) => { sent.push(entry.completion_id); return entry.completion_id !== 'id-a' }, storage)
  assert.equal(done, false)
  assert.deepEqual(sent, ['id-a'], 'the second entry is not sent past a failed first one')
  assert.deepEqual(readPending('alice', storage), [first, second])
})

test('concurrent flushes for one account share one run', async () => {
  const storage = memoryStorage()
  const completion = { level_key: 'c1l1', stars: 3, wpm: 25, seconds: 42, completion_id: 'id-c' }
  enqueuePending('alice', completion, storage)
  let attempts = 0
  const send = async () => { attempts += 1; await new Promise(resolve => setTimeout(resolve, 5)); return true }
  const results = await Promise.all([
    flushPendingCompletions('alice', 'token', send, storage),
    flushPendingCompletions('alice', 'token', send, storage),
  ])
  assert.deepEqual(results, [true, true])
  assert.equal(attempts, 1)
})
