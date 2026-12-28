import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SPRINT_SECONDS, sprintFinished, sprintRemainingMs } from '../client/app/src/sprint.ts'
import { sprintHistory, saveSprint } from '../client/app/src/sprintPassages.ts'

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

test('sprint timer counts down and finishes at zero', () => {
  assert.equal(sprintRemainingMs(null, 1000), SPRINT_SECONDS * 1000)
  assert.equal(sprintRemainingMs(1000, 11_000), 50_000)
  assert.equal(sprintRemainingMs(1000, 61_000), 0)
  assert.equal(sprintFinished(null, 999_999), false)
  assert.equal(sprintFinished(1000, 60_999), false)
  assert.equal(sprintFinished(1000, 61_000), true)
})

test('fresh runs store only versioned best and last speed per learner', t => {
  const { storage, state } = memoryStorage()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  assert.equal(saveSprint(46, 'maya'), true)
  assert.equal(saveSprint(37, 'maya'), true)
  assert.deepEqual(sprintHistory('maya'), { best: 46, last: 37 })
  assert.deepEqual(sprintHistory(), { best: 0, last: null })
  assert.equal(state.size, 1)
  Object.defineProperty(globalThis, 'localStorage', { get() { throw Error('disabled') } })
  assert.equal(saveSprint(40), false)
  assert.equal(sprintHistory().last, null)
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
