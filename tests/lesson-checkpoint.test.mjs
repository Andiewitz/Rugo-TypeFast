import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkpointStore } from '../client/app/src/components/lesson/checkpoint.ts'

function device() {
  const entries = new Map()
  return {
    getItem: key => entries.get(key),
    setItem: (key, val) => entries.set(key, val),
    removeItem: key => entries.delete(key),
  }
}

const result = {
  passed: true, wpm: 30, accuracy: 100, seconds: 2, correctChars: 5,
  attempts: 5, correctAttempts: 5, mistakes: {}, mistakeCount: 0, samples: [],
}
const run = { rounds: Array(10).fill('hello'), passed: Array(8).fill(result) }

test('restore round nine only for the same account, edition and level', () => {
  const storage = device()
  const store = checkpointStore('a', 'v4', 2, storage)
  assert.equal(store.save(run), true)
  assert.deepEqual(checkpointStore('a', 'v4', 2, storage).read(), run)
  assert.equal(checkpointStore('b', 'v4', 2, storage).read(), null)
  assert.equal(checkpointStore('a', 'v3', 2, storage).read(), null)
  assert.equal(checkpointStore('a', 'v4', 3, storage).read(), null)
  assert.equal(store.clear(), true)
  assert.equal(store.read(), null)
})

test('invalid, failed and completed runs never resume', () => {
  const store = checkpointStore('a', 'v4', 2, device())
  for (const passed of [[{}], [null], [{ ...result, passed: false }], Array(10).fill(result)]) {
    store.save({ ...run, passed })
    assert.equal(store.read(), null)
  }
})

test('storage refusal is reported and does not interrupt typing', () => {
  const store = checkpointStore('a', 'v4', 2, {})
  assert.equal(store.save(run), false)
  assert.equal(store.read(), null)
  assert.equal(store.clear(), false)
})

import { continueAt } from '../client/app/src/courseProgress.ts'

test('placement survives optional early practice and yields to later clears', () => {
  assert.equal(continueAt(0, 25, 65), 25)
  assert.equal(continueAt(1, 25, 65), 25)
  assert.equal(continueAt(26, 25, 65), 26)
  assert.equal(continueAt(65, 0, 65), 64)
})

test('silently ignored writes never report a saved checkpoint', () => {
  const store = checkpointStore('a', 'v4', 0, { ...device(), setItem() {} })
  assert.equal(store.save(run), false)
})
