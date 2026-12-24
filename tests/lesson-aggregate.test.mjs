import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { aggregateRounds } from '../client/app/src/components/lesson/aggregateRounds.ts'

test('aggregates time, characters, accuracy and mistakes across rounds', () => {
  const a = { seconds: 10, correctChars: 20, attempts: 22, correctAttempts: 20, mistakeCount: 2, mistakes: { a: 2 }, samples: [{seconds: 10, wpm: 24}] }
  const b = { seconds: 5, correctChars: 15, attempts: 15, correctAttempts: 15, mistakeCount: 0, mistakes: {}, samples: [{seconds: 5, wpm: 36}] }
  const result = aggregateRounds([a, b])
  assert.equal(result.wpm, 28)
  assert.equal(result.accuracy, 94)
  assert.equal(result.mistakeCount, 2)
  assert.deepEqual(result.samples.map(sample => sample.seconds), [10, 15])
  assert.equal(result.passed, true)
})
test('an attempt with no rounds reports no speed instead of dividing by zero', () => {
  const result = aggregateRounds([])
  assert.equal(result.wpm, 0)
  assert.equal(result.accuracy, 100)
  assert.equal(result.mistakeCount, 0)
  assert.deepEqual(result.samples, [])
})

import { recordRetry } from '../client/app/src/components/lesson/aggregateRounds.ts'

test('failed attempts retain time and missed keys separately from scored rounds', () => {
  const first = recordRetry({count:0, seconds:0, mistakes:{}}, {seconds:12, mistakes:{a:6}})
  const next = recordRetry(first, {seconds:19, mistakes:{a:1,b:5}})
  assert.deepEqual(next, { count:2, seconds:31, mistakes:{a:7,b:5} })
  assert.equal(first.mistakes.a, 6)
})
