import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  applyCompletion,
  clearProgressCache,
  enqueuePending,
  flushPendingCompletions,
  importLegacyProgress,
  progressFromSnapshot,
  readPending,
  readProgressCache,
  writeProgressCache,
} from '../client/app/src/progressServer.ts'
import { streakSummary } from '../client/app/src/streak.ts'
import { initialProgress } from '../client/app/src/progress.ts'

function memoryStorage() {
  const state = new Map()
  const storage = {
    getItem: key => (state.has(key) ? state.get(key) : null),
    setItem: (key, value) => { state.set(key, String(value)) },
    removeItem: key => { state.delete(key) },
  }
  return { storage, state }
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

test('a placement jump marks skipped levels as unearned', () => {
  const next = applyCompletion(initialProgress(), 10, 3, 40, 30)
  assert.equal(next.completed, 11)
  assert.equal(next.stars[10], 3)
  assert.deepEqual(next.unearnedLevels, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
})

test('two accounts keep separate caches on one device', () => {
  const { storage } = memoryStorage()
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
  const { storage } = memoryStorage()
  const completion = { level_key: 'c1l1', stars: 3, wpm: 25, seconds: 42, completion_id: 'id-1' }
  enqueuePending('alice', completion, storage)
  enqueuePending('alice', completion, storage)
  assert.deepEqual(readPending('alice', storage), [completion], 'the same id is queued once')
  assert.deepEqual(readPending('bob', storage), [], 'another account sees an empty queue')
})

test('a failed send keeps the entry and a retry sends it once', async () => {
  const { storage } = memoryStorage()
  const completion = { level_key: 'c1l1', stars: 3, wpm: 25, seconds: 42, completion_id: 'id-9' }
  enqueuePending('alice', completion, storage)
  let attempts = 0
  const send = async () => { attempts += 1; return attempts >= 2 }

  assert.equal(await flushPendingCompletions('alice', 'token', send, storage), 'pending', 'first flush fails and keeps the entry')
  assert.deepEqual(readPending('alice', storage), [completion])
  assert.equal(await flushPendingCompletions('alice', 'token', send, storage), 'confirmed', 'retry succeeds')
  assert.deepEqual(readPending('alice', storage), [])
  assert.equal(await flushPendingCompletions('alice', 'token', send, storage), 'confirmed')
  assert.equal(attempts, 2, 'an empty queue sends nothing more')
})

test('a queue stops at the first failure so order is kept', async () => {
  const { storage } = memoryStorage()
  const first = { level_key: 'c1l1', stars: 1, wpm: 10, seconds: 5, completion_id: 'id-a' }
  const second = { level_key: 'c1l2', stars: 1, wpm: 10, seconds: 5, completion_id: 'id-b' }
  enqueuePending('alice', first, storage)
  enqueuePending('alice', second, storage)
  const sent = []
  const done = await flushPendingCompletions('alice', 'token', async (_token, entry) => { sent.push(entry.completion_id); return entry.completion_id !== 'id-a' }, storage)
  assert.equal(done, 'pending')
  assert.deepEqual(sent, ['id-a'], 'the second entry is not sent past a failed first one')
  assert.deepEqual(readPending('alice', storage), [first, second])
})

test('concurrent flushes for one account share one run', async () => {
  const { storage } = memoryStorage()
  const completion = { level_key: 'c1l1', stars: 3, wpm: 25, seconds: 42, completion_id: 'id-c' }
  enqueuePending('alice', completion, storage)
  let attempts = 0
  const send = async () => { attempts += 1; await new Promise(resolve => setTimeout(resolve, 5)); return true }
  const results = await Promise.all([
    flushPendingCompletions('alice', 'token', send, storage),
    flushPendingCompletions('alice', 'token', send, storage),
  ])
  assert.deepEqual(results, ['confirmed', 'confirmed'])
  assert.equal(attempts, 1)
})

test('a legacy blob imports once and is cleared after the server accepts it', async () => {
  const { storage, state } = memoryStorage()
  storage.setItem('rugo-progress', JSON.stringify({
    completed: 2, stars: [3, 1], courseVersion: 4, unearnedLevels: [], xp: 40, bestWpm: 45,
    lessons: 7, seconds: 300, dates: ['2026-12-13', '2026-12-14'],
    today: '2026-12-14', todayLessons: 1, todaySeconds: 60, todayBest: 40,
  }))
  let sent = null
  let accepted = false
  const send = async (_token, levels, totals) => { sent = { levels, totals }; return accepted }

  // First send fails: the blob stays, so the next sign-in retries.
  assert.equal(await importLegacyProgress('token', send, storage), false)
  assert.deepEqual(sent.levels, [
    { key: 'c1l1', stars: 3, best_wpm: 0 },
    { key: 'c1l2', stars: 1, best_wpm: 0 },
  ])
  assert.equal(sent.totals.lessons, 7)
  assert.equal(sent.totals.seconds, 300)
  assert.deepEqual(sent.totals.activity_days, ['2026-12-13', '2026-12-14'])
  assert.notEqual(state.get('rugo-progress'), undefined)

  // Server accepts: the blob is cleared and a second run sends nothing.
  accepted = true
  assert.equal(await importLegacyProgress('token', send, storage), true)
  assert.equal(state.get('rugo-progress'), undefined)
  sent = null
  assert.equal(await importLegacyProgress('token', send, storage), true)
  assert.equal(sent, null)
})

test('no legacy blob means no import and no clear', async () => {
  const { storage } = memoryStorage()
  let calls = 0
  const send = async () => { calls++; return true }
  assert.equal(await importLegacyProgress('token', send, storage), true)
  assert.equal(calls, 0)
})

test('storage refusal retains the lesson and retries the same id from memory', async () => {
  const storage = { getItem() { throw Error('blocked') }, setItem() { throw Error('blocked') } }
  const lesson = { level_key: 'c1l3', stars: 3, wpm: 40, seconds: 10, completion_id: 'id-memory' }
  assert.equal(enqueuePending('offline', lesson, storage), false)
  const sent = []
  const send = async (_, entry) => { sent.push(entry); return sent.length === 2 }
  assert.equal(await flushPendingCompletions('offline', 'token', send, storage), 'pending')
  assert.deepEqual(readPending('other', storage), [])
  assert.equal(await flushPendingCompletions('offline', 'token', send, storage), 'confirmed')
  assert.deepEqual(sent, [lesson, lesson])
  assert.deepEqual(readPending('offline', storage), [])
})

test('a failed removal cannot cause an endless loop on stale persisted ids', async () => {
  const { storage } = memoryStorage()
  enqueuePending('full', { level_key: 'c1l1', completion_id: 'once' }, storage)
  storage.setItem = () => { throw Error('quota') }
  let sends = 0
  assert.equal(await flushPendingCompletions('full', 'token', async () => ++sends === 1, storage), 'confirmed')
  assert.equal(sends, 1)
})

test('quests keep server totals across local midnight in Manila', t => {
  const tz = process.env.TZ
  process.env.TZ = 'Asia/Manila'
  t.after(() => { if (tz) process.env.TZ = tz; else delete process.env.TZ })
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-17T20:00:00Z') })
  const progress = progressFromSnapshot({ levels: [], today: { day: '2026-12-17', lessons: 3 } })
  assert.equal(progress.todayLessons, 3)
  const next = applyCompletion(progress, 0, 3, 55, 34)
  assert.equal(next.todayLessons, 4)
  assert.deepEqual(next.dates, ['2026-12-17'])
  assert.equal(streakSummary(next.dates).todayDone, true)
  assert.equal(streakSummary(['2026-12-17']).atRisk, false)
  t.mock.timers.tick(4 * 3600000)
  assert.equal(applyCompletion(next, 1, 3, 41, 34).todayLessons, 1)
})

test('a browser that silently ignores storage writes still sends the completion', async () => {
  const storage = { getItem: () => null, setItem: () => {} }
  const completion = { completion_id: 'recover', level_key: 'c1l1' }
  assert.equal(enqueuePending('silent', completion, storage), false)
  const sent = []
  const send = async (_, item) => { sent.push(item); return true }
  assert.equal(await flushPendingCompletions('silent', 'token', send, storage), 'confirmed')
  assert.deepEqual(sent, [completion])
})

test('validation failures remain recoverable without blocking later lessons', async () => {
  const { storage } = memoryStorage()
  const user = 'validation'
  const sent = []
  for (const id of ['one','two']) enqueuePending(user, {level_key:'c1l1', completion_id:id}, storage)
  const send = async (_, entry) => {
    sent.push(entry.completion_id)
    return entry.completion_id === 'one' ? 'rejected' : true
  }
  assert.equal(await flushPendingCompletions(user, 't', send, storage), 'rejected')
  assert.deepEqual(sent, ['one','two'])
  assert.equal(readPending(user, storage)[0].rejected, true)
  await flushPendingCompletions(user, 't', send, storage)
  assert.deepEqual(sent, ['one','two'])
  const retried = []
  await flushPendingCompletions(user, 't', async (_, entry) => { retried.push(entry); return true }, storage, true)
  assert.deepEqual(retried, [{level_key:'c1l1',completion_id:'one'}])
  assert.deepEqual(readPending(user, storage), [])
})

test('authentication failures preserve every pending id', async () => {
  const { storage } = memoryStorage()
  enqueuePending('expired', {level_key:'c1l1',completion_id:'one'}, storage)
  assert.equal(await flushPendingCompletions('expired','t',async () => 'unauthorized', storage), 'unauthorized')
  assert.equal(readPending('expired', storage)[0].completion_id, 'one')
})

test('joining a flush sees the same expired session as the sender', async () => {
  const { storage } = memoryStorage()
  enqueuePending('joined', { level_key: 'c1l1', completion_id: 'one' }, storage)
  let calls = 0
  const send = async () => { calls++; return 'unauthorized' }
  const run = () => flushPendingCompletions('joined', 'expired', send, storage)
  assert.deepEqual(await Promise.all([run(), run()]), ['unauthorized', 'unauthorized'])
  assert.equal(calls, 1)
})

test('a renewed login waits for the old send then reuses the same completion ID', async () => {
  const { storage } = memoryStorage()
  enqueuePending('renewed', { level_key: 'c1l1', completion_id: 'one' }, storage)
  const attempts = []
  const send = async (token, entry) => {
    attempts.push([token, entry.completion_id])
    return token === 'expired' ? 'unauthorized' : true
  }
  const run = token => flushPendingCompletions('renewed', token, send, storage)
  await Promise.all([run('expired'), run('new'), run('new')])
  assert.deepEqual(attempts, [['expired', 'one'], ['new', 'one']])
  assert.deepEqual(readPending('renewed', storage), [])
})

test('explicit retry during background delivery still visits previously rejected IDs', async () => {
  const { storage } = memoryStorage()
  enqueuePending('retry', { level_key: 'c1l1', completion_id: 'old', rejected: true }, storage)
  enqueuePending('retry', { level_key: 'c1l2', completion_id: 'new' }, storage)
  const attempts = []
  const send = async (_, entry) => { attempts.push(entry.completion_id); return true }
  const run = manual => flushPendingCompletions('retry', 'token', send, storage, manual)
  await Promise.all([run(false), run(true)])
  assert.deepEqual(attempts, ['new', 'old'])
  assert.deepEqual(readPending('retry', storage), [])
})

test('a throttled delivery stops the queue without changing its IDs or order', async () => {
  const { storage } = memoryStorage()
  const expected = ['one', 'two'].map(id => ({ level_key: 'c1l1', completion_id: id }))
  for (const row of expected) enqueuePending('slow', row, storage)
  const sent = []
  const result = await flushPendingCompletions('slow', 't', async (_, entry) => {
    sent.push(entry.completion_id)
    return { retryAt: 10000 }
  }, storage)
  assert.deepEqual(result, { retryAt: 10000 })
  assert.deepEqual(sent, ['one'])
  assert.deepEqual(readPending('slow', storage), expected)
})

test('cooldowns honor both Retry-After forms and bound fallback backoff', async () => {
  const { retryTime, retryDelay } = await import('../client/app/src/apiRetry.ts')
  assert.equal(retryTime('4', 1000), 5000)
  assert.equal(retryTime('Thu, 01 Jan 1970 00:00:05 GMT', 1000), 5000)
  assert.equal(retryTime(null, 1000), 3000)
  assert.equal(retryDelay(0, 65000, 5000), 60000)
  assert.equal(retryDelay(200), 30000)
})
