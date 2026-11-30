import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PROGRESS_OWNER_KEY,
  accountProgressKey,
  applyAccountSwitch,
  planAccountSwitch,
} from '../client/app/src/progressAccounts.ts'
import { PROGRESS_STORAGE_KEY } from '../client/app/src/progress.ts'

const progress = (overrides = {}) => ({
  completed: 0, stars: [], courseVersion: 4, unearnedLevels: [], xp: 0, bestWpm: 0,
  lessons: 0, seconds: 0, dates: [], today: '2026-11-30',
  todayLessons: 0, todaySeconds: 0, todayBest: 0, ...overrides,
})

function memoryStorage() {
  const values = new Map()
  return {
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)) },
    removeItem: key => { values.delete(key) },
  }
}

test('anonymous progress is adopted by the first account that signs in', () => {
  const active = progress({ completed: 3, stars: [3, 2, 1], lessons: 4, seconds: 90 })
  const result = planAccountSwitch(null, 'account-a', active, null)

  assert.equal(result.progress, active)
  assert.equal(result.upload, active)
  assert.equal(result.stash, null)
})

test('the same account keeps its device progress', () => {
  const active = progress({ completed: 2, lessons: 2 })
  const result = planAccountSwitch('account-a', 'account-a', active, null)

  assert.equal(result.progress, active)
  assert.equal(result.upload, active)
  assert.equal(result.stash, null)
})

test('a different account never uploads the outgoing progress', () => {
  const accountA = progress({ completed: 3, stars: [3, 2, 1], lessons: 5, seconds: 300 })
  const result = planAccountSwitch('account-a', 'account-b', accountA, null)

  assert.equal(result.progress.completed, 0)
  assert.equal(result.progress.lessons, 0)
  assert.equal(result.upload, null, 'nothing from account A may be imported')
  assert.equal(result.stash?.owner, 'account-a')
  assert.equal(result.stash?.progress, accountA)
})

test('a returning account resumes its own saved copy, not the active one', () => {
  const accountA = progress({ completed: 4, lessons: 9, seconds: 500 })
  const accountB = progress({ completed: 1, stars: [4], lessons: 2, seconds: 40 })
  const result = planAccountSwitch('account-b', 'account-a', accountB, accountA)

  assert.equal(result.progress, accountA)
  assert.equal(result.upload, accountA)
  assert.equal(result.stash?.owner, 'account-b')
})

test('switching accounts stashes each blob and restores it on the way back', () => {
  globalThis.localStorage = memoryStorage()
  const accountA = progress({ completed: 5, lessons: 12, seconds: 700 })
  const accountB = progress({ completed: 1, lessons: 1, seconds: 20 })

  const first = applyAccountSwitch('account-a', progress())
  assert.equal(first.upload?.completed, 0)
  assert.equal(globalThis.localStorage.getItem(PROGRESS_OWNER_KEY), 'account-a')

  const switched = applyAccountSwitch('account-b', accountA)
  assert.equal(switched.progress.completed, 0)
  assert.equal(switched.upload, null)
  assert.equal(globalThis.localStorage.getItem(PROGRESS_OWNER_KEY), 'account-b')
  assert.equal(
    JSON.parse(globalThis.localStorage.getItem(accountProgressKey('account-a'))).completed,
    5,
  )
  assert.equal(JSON.parse(globalThis.localStorage.getItem(PROGRESS_STORAGE_KEY)).completed, 0)

  const returning = applyAccountSwitch('account-a', accountB)
  assert.equal(returning.progress.completed, 5)
  assert.equal(returning.upload.completed, 5)
  assert.equal(globalThis.localStorage.getItem(accountProgressKey('account-a')), null)
  assert.equal(
    JSON.parse(globalThis.localStorage.getItem(accountProgressKey('account-b'))).completed,
    1,
  )
  assert.equal(JSON.parse(globalThis.localStorage.getItem(PROGRESS_STORAGE_KEY)).completed, 5)
})

test('a signed-in device from before owner markers is treated as anonymous once', () => {
  globalThis.localStorage = memoryStorage()
  globalThis.localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(progress({ completed: 2, lessons: 2 })))

  const result = applyAccountSwitch('account-a', progress({ completed: 2, lessons: 2 }))
  assert.equal(result.upload.completed, 2)
  assert.equal(globalThis.localStorage.getItem(PROGRESS_OWNER_KEY), 'account-a')

  const again = applyAccountSwitch('account-b', { ...progress({ completed: 2, lessons: 2 }) })
  assert.equal(again.upload, null, 'the second account cannot adopt account A\'s progress')
})
