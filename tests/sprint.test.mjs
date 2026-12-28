import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SPRINT_SECONDS,
  SPRINT_TEXTS,
  readSprintBest,
  sprintBestKey,
  sprintFinished,
  sprintRemainingMs,
  sprintStats,
  sprintText,
  writeSprintBest,
} from '../client/app/src/sprint.ts'

function memoryStorage() {
  const state = new Map()
  return {
    storage: {
      getItem: key => (state.has(key) ? state.get(key) : null),
      setItem: (key, value) => { state.set(key, String(value)) },
    },
    state,
  }
}

test('sprintText cycles through the built-in passages', () => {
  assert.equal(sprintText(0), SPRINT_TEXTS[0])
  assert.equal(sprintText(SPRINT_TEXTS.length), SPRINT_TEXTS[0])
  assert.equal(sprintText(-1), SPRINT_TEXTS[1])
  assert.equal(sprintText(Number.NaN), SPRINT_TEXTS[0])
})

test('sprintStats scores correct characters, accuracy, and WPM', () => {
  const text = 'hello world'
  const result = sprintStats(text, 'hello', 10_000)
  assert.equal(result.correctChars, 5)
  assert.equal(result.typedChars, 5)
  assert.equal(result.accuracy, 100)
  assert.equal(result.wpm, 6)
  assert.equal(result.seconds, 10)
  const wrong = sprintStats(text, 'hxllo', 10_000)
  assert.equal(wrong.correctChars, 4)
  assert.equal(wrong.accuracy, 80)
  assert.equal(sprintStats(text, '', 10_000).accuracy, 0)
  assert.equal(sprintStats(text, 'hello world extra', 10_000).typedChars, 11)
})

test('sprint timer counts down and finishes at zero', () => {
  assert.equal(sprintRemainingMs(null, 1000), SPRINT_SECONDS * 1000)
  assert.equal(sprintRemainingMs(1000, 11_000), 50_000)
  assert.equal(sprintRemainingMs(1000, 61_000), 0)
  assert.equal(sprintFinished(null, 999_999), false)
  assert.equal(sprintFinished(1000, 60_999), false)
  assert.equal(sprintFinished(1000, 61_000), true)
})

test('sprint best is stored per account and only improves', () => {
  const { storage } = memoryStorage()
  assert.equal(sprintBestKey('alice'), 'rugo-sprint-best-alice')
  assert.equal(sprintBestKey(), 'rugo-sprint-best-guest')
  assert.equal(readSprintBest('alice', storage), 0)
  assert.equal(writeSprintBest(42, 'alice', storage), true)
  assert.equal(readSprintBest('alice', storage), 42)
  assert.equal(writeSprintBest(30, 'alice', storage), true)
  assert.equal(readSprintBest('alice', storage), 42)
  assert.equal(writeSprintBest(55, 'alice', storage), true)
  assert.equal(readSprintBest('alice', storage), 55)
  assert.equal(readSprintBest('bob', storage), 0)
  const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  assert.equal(readSprintBest('alice', broken), 0)
  assert.equal(writeSprintBest(10, 'alice', broken), false)
})

import { sprintWindow } from '../client/app/src/sprint.ts'

test('sprint offers an unbroken minute of text including the boundary spaces', () => {
  const sample = SPRINT_TEXTS.join(' ') + ' ' + SPRINT_TEXTS.join(' ')
  for (let i = 0; i < sample.length; i++) {
    const { text, start, visible } = sprintWindow(0, i)
    assert.equal(text.slice(0,i), sample.slice(0,i))
    assert.equal(visible[i - start], sample[i])
  }
  const final = sprintStats(sprintWindow(0, sample.length).text, sample, 60_000)
  assert.equal(final.accuracy, 100)
  assert.equal(final.correctChars, sample.length)
})

import { scoreWords, sprintDrill, sprintSpeed } from '../client/app/src/sprintScoring.ts'
import { sprintPassage } from '../client/app/src/sprintPassages.ts'

test('one omission stops at a word boundary and backspace can repair it', () => {
  const target = 'the quick brown fox'.split(' ')
  const missed = scoreWords(target, 'the qick brown ')
  assert.equal(missed.matches, 15)
  assert.equal(missed.match, 94)
  assert.equal(missed.words[2].edits, 0)
  assert.equal(missed.cursor, 3)
  assert.equal(scoreWords(target, 'the quick bro').match, 100)
  assert.equal(scoreWords(target, 'the  quick brown ').edits, 1)
  assert.equal(scoreWords(target, 'thequick brown ').edits, 1)
  assert.equal(scoreWords(target, 'the qquick brown ').edits, 1)
  assert.equal(scoreWords(target, 'the quick brown fox').matches, 19)
  assert.equal(scoreWords(target, '').match, 0)
  assert.equal(sprintSpeed(3, 4999), null)
  assert.equal(sprintSpeed(228, 60000), 46)
})

test('coaching requires two independent examples and never uses typed text', () => {
  const words = ['quick','quiet','quill']
  assert.equal(sprintDrill(scoreWords(words,'qick quiet ').words), null)
  assert.equal(sprintDrill(scoreWords(words,'qick qiet ').words).text, 'quick quiet quick quiet')
})

test('the same seed reproduces a full minute without repeating a prompt', () => {
  const passages = sprintPassage(42)
  assert.equal(new Set(passages).size, passages.length)
  assert.ok(passages.join(' ').length > 2500)
  assert.deepEqual(sprintPassage(42), passages)
  assert.notEqual(sprintPassage(43)[0], passages[0])
})
