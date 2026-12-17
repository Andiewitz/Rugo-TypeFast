import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { adaptiveRounds, MIN_ATTEMPTS, recordAttempt, sanitizeKeyModel, weakestKeys } from '../client/app/src/components/lesson/adaptive.ts'
import { clearKeyModel, KEY_MODEL_STORAGE_KEY, readKeyModel, writeKeyModel } from '../client/app/src/components/lesson/adaptiveStore.ts'
import { roundBanks } from '../client/app/src/components/lesson/rounds.ts'

function seeded(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, value) },
    removeItem: key => { data.delete(key) },
  }
}

const allSnippets = new Set(Object.values(roundBanks).flatMap(levels => levels.flat()))

test('recordAttempt counts expected keys and mistakes without changing the input', () => {
  const empty = {}
  const first = recordAttempt(empty, 'aab', { a: 1 })
  assert.deepEqual(empty, {})
  assert.deepEqual(first, { a: { attempts: 2, errors: 1 }, b: { attempts: 1, errors: 0 } })
  const second = recordAttempt(first, 'ba', { b: 2 })
  assert.deepEqual(second, { a: { attempts: 3, errors: 1 }, b: { attempts: 2, errors: 2 } })
  assert.deepEqual(first, { a: { attempts: 2, errors: 1 }, b: { attempts: 1, errors: 0 } })
})

test('recordAttempt ignores zero and negative mistake counts', () => {
  const model = recordAttempt({}, 'ab', { a: 0, b: -2, c: 1 })
  assert.deepEqual(model, {
    a: { attempts: 1, errors: 0 },
    b: { attempts: 1, errors: 0 },
    c: { attempts: 0, errors: 1 },
  })
})

test('weakestKeys ranks by smoothed error rate and hides low-exposure keys', () => {
  const model = {
    a: { attempts: 10, errors: 1 },
    b: { attempts: 4, errors: 2 },
    c: { attempts: 2, errors: 2 },
    d: { attempts: 10, errors: 1 },
    e: { attempts: 50, errors: 0 },
  }
  assert.deepEqual(weakestKeys(model, 10).map(entry => entry.key), ['b', 'a', 'd', 'e'])
  assert.deepEqual(weakestKeys(model, 2).map(entry => entry.key), ['b', 'a'])
  assert.deepEqual(weakestKeys(model, 0), [])
  assert.equal(weakestKeys({ c: { attempts: MIN_ATTEMPTS - 1, errors: 2 } }).length, 0)
  assert.deepEqual(weakestKeys({}), [])
})

test('weakestKeys does not let one lucky miss outrank steady misses', () => {
  const model = {
    x: { attempts: 4, errors: 1 },
    y: { attempts: 20, errors: 2 },
  }
  // Smoothed: x = 2/6 = 0.333, y = 3/22 = 0.136.
  assert.deepEqual(weakestKeys(model).map(entry => entry.key), ['x', 'y'])
  const steady = {
    x: { attempts: 60, errors: 12 },
    y: { attempts: 4, errors: 1 },
  }
  // Smoothed: x = 13/62 = 0.210, y = 2/6 = 0.333.
  assert.deepEqual(weakestKeys(steady).map(entry => entry.key), ['y', 'x'])
})

test('weakestKeys breaks ties by error count, then alphabetically', () => {
  const model = {
    z: { attempts: 3, errors: 1 },
    a: { attempts: 3, errors: 1 },
    m: { attempts: 6, errors: 2 },
  }
  // Same smoothed score 2/5 for 3/1. m: 3/8 = 0.375 is lower.
  assert.deepEqual(weakestKeys(model).map(entry => entry.key), ['a', 'z', 'm'])
})

test('adaptiveRounds returns ten unique authored snippets', () => {
  const rounds = adaptiveRounds({}, seeded(7))
  assert.equal(rounds.length, 10)
  assert.equal(new Set(rounds).size, 10)
  for (const text of rounds) assert.ok(allSnippets.has(text), `not an authored snippet: ${text}`)
})

test('adaptiveRounds packs weak keys into the session', () => {
  const model = { q: { attempts: 10, errors: 9 }, z: { attempts: 10, errors: 8 }, x: { attempts: 10, errors: 7 } }
  const rounds = adaptiveRounds(model, seeded(11))
  assert.equal(rounds.length, 10)
  const weak = new Set(['q', 'z', 'x'])
  const coverage = text => [...text].filter(char => weak.has(char)).length
  const selected = rounds.reduce((sum, text) => sum + coverage(text), 0)
  // Any random ten from the pool average far fewer weak keys than the
  // adaptive selection; compare against the pool average for a hard oracle.
  const poolTexts = [...allSnippets]
  const poolAverage = poolTexts.reduce((sum, text) => sum + coverage(text), 0) / poolTexts.length
  assert.ok(selected / rounds.length > poolAverage * 2, `adaptive ${selected / rounds.length} vs pool ${poolAverage}`)
  // Every selected round should contain at least one weak key.
  for (const text of rounds) assert.ok(coverage(text) > 0, `round has no weak key: ${text}`)
})

test('adaptiveRounds is deterministic for a given seed and varies across seeds', () => {
  const model = { f: { attempts: 8, errors: 4 }, j: { attempts: 8, errors: 5 } }
  assert.deepEqual(adaptiveRounds(model, seeded(3)), adaptiveRounds(model, seeded(3)))
  assert.notDeepEqual(adaptiveRounds(model, seeded(3)), adaptiveRounds(model, seeded(4)))
})

test('adaptiveRounds caps each chapter-level at two picks first', () => {
  const model = { e: { attempts: 10, errors: 10 } }
  const rounds = adaptiveRounds(model, seeded(5), 10)
  const groupOf = new Map()
  for (const [chapter, levels] of Object.entries(roundBanks)) {
    levels.forEach((bank, index) => { for (const text of bank) if (!groupOf.has(text)) groupOf.set(text, `${chapter}:${index}`) })
  }
  const counts = new Map()
  for (const text of rounds) {
    const group = groupOf.get(text)
    counts.set(group, (counts.get(group) || 0) + 1)
  }
  // If enough distinct groups qualify, no group should hold more than 2.
  const qualifying = new Set()
  for (const [chapter, levels] of Object.entries(roundBanks)) {
    levels.forEach((bank, index) => { if (bank.some(text => text.includes('e'))) qualifying.add(`${chapter}:${index}`) })
  }
  if (qualifying.size >= 5) {
    for (const count of counts.values()) assert.ok(count <= 2, `group over cap: ${count}`)
  }
})

test('adaptiveRounds handles zero count and no data', () => {
  assert.deepEqual(adaptiveRounds({}, seeded(1), 0), [])
  const rounds = adaptiveRounds({}, seeded(1), 3)
  assert.equal(rounds.length, 3)
})

test('sanitizeKeyModel drops malformed entries', () => {
  const cleaned = sanitizeKeyModel({
    a: { attempts: 2.9, errors: 1.2 },
    b: { attempts: -1, errors: 0 },
    c: { attempts: '4', errors: 1 },
    d: { attempts: 0, errors: 0 },
    ee: { attempts: 3, errors: 1 },
    f: null,
    g: { attempts: 5, errors: 2 },
  })
  assert.deepEqual(cleaned, {
    a: { attempts: 2, errors: 1 },
    g: { attempts: 5, errors: 2 },
  })
  assert.deepEqual(sanitizeKeyModel(null), {})
  assert.deepEqual(sanitizeKeyModel([1, 2]), {})
  assert.deepEqual(sanitizeKeyModel('nope'), {})
})

test('readKeyModel and writeKeyModel round-trip and survive corrupt data', () => {
  const storage = fakeStorage()
  assert.deepEqual(readKeyModel(storage), {})
  const model = { a: { attempts: 5, errors: 2 } }
  assert.equal(writeKeyModel(model, storage), true)
  assert.deepEqual(readKeyModel(storage), model)
  assert.deepEqual(JSON.parse(storage.getItem(KEY_MODEL_STORAGE_KEY)), model)

  assert.deepEqual(readKeyModel(fakeStorage({ [KEY_MODEL_STORAGE_KEY]: '{broken' })), {})
  assert.deepEqual(readKeyModel(fakeStorage({ [KEY_MODEL_STORAGE_KEY]: '"text"' })), {})

  const throwing = { getItem() { throw new Error('no') }, setItem() { throw new Error('no') }, removeItem() { throw new Error('no') } }
  assert.deepEqual(readKeyModel(throwing), {})
  assert.equal(writeKeyModel(model, throwing), false)
  clearKeyModel(throwing)
})

test('clearKeyModel removes the saved model', () => {
  const storage = fakeStorage()
  writeKeyModel({ a: { attempts: 4, errors: 1 } }, storage)
  clearKeyModel(storage)
  assert.equal(storage.getItem(KEY_MODEL_STORAGE_KEY), null)
  assert.deepEqual(readKeyModel(storage), {})
})
