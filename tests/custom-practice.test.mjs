import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CUSTOM_SAMPLE_TEXT,
  CUSTOM_TEXT_MAX,
  CUSTOM_TEXT_MIN,
  customPracticeStats,
  normalizeCustomText,
  validateCustomText,
} from '../client/app/src/customPractice.ts'

test('custom text normalizes line endings and preserves code indentation', () => {
  assert.equal(normalizeCustomText('  hello\r\nworld\r  '), '  hello\nworld\n  ')
  assert.equal(normalizeCustomText('   '), '   ')
})

test('custom text validation enforces a useful length', () => {
  assert.deepEqual(validateCustomText(''), { ok: false, error: 'Enter some text to practice.' })
  assert.deepEqual(validateCustomText('   '), { ok: false, error: 'Enter some text to practice.' })
  assert.deepEqual(validateCustomText('too short'), { ok: false, error: `Add at least ${CUSTOM_TEXT_MIN} characters.` })
  assert.equal(validateCustomText(CUSTOM_SAMPLE_TEXT).ok, true)
  const long = 'a'.repeat(CUSTOM_TEXT_MAX + 1)
  assert.deepEqual(validateCustomText(long), { ok: false, error: `Limit custom text to ${CUSTOM_TEXT_MAX} characters.` })
  const exact = 'a'.repeat(CUSTOM_TEXT_MAX)
  assert.equal(validateCustomText(exact).ok, true)
})

test('customPracticeStats tracks speed, accuracy, and completion', () => {
  const text = 'hello world'
  const partial = customPracticeStats(text, 'hello', 10_000)
  assert.equal(partial.correctChars, 5)
  assert.equal(partial.typedChars, 5)
  assert.equal(partial.accuracy, 100)
  assert.equal(partial.wpm, 6)
  assert.equal(partial.done, false)
  const wrong = customPracticeStats(text, 'hxllo', 10_000)
  assert.equal(wrong.accuracy, 80)
  const done = customPracticeStats(text, 'hello world', 10_000)
  assert.equal(done.done, true)
  assert.equal(done.accuracy, 100)
  assert.equal(customPracticeStats(text, '', 0).accuracy, 0)
})
