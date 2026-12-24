import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyText, inviteLink, normalizeHandle, readCachedHandle, resultShareText, shareResult, writeCachedHandle } from '../client/app/src/share.ts'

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

test('resultShareText includes the result and daily context without email or seconds', () => {
  const text = resultShareText({
    lessonName: 'Home row: A to G',
    wpm: 42.4,
    accuracy: 97.6,
    stars: 3,
    streak: 4,
    todayLessons: 2,
    leagueRank: 7,
  })
  assert.match(text, /Home row: A to G/)
  assert.match(text, /42 WPM/)
  assert.match(text, /98% accuracy/)
  assert.match(text, /3\/3 stars/)
  assert.match(text, /4-day streak/)
  assert.match(text, /2 lessons today/)
  assert.match(text, /#7 in today's league/)
  assert.doesNotMatch(text, /seconds|email|@/)
})

test('resultShareText handles a failed lesson and missing daily context', () => {
  const text = resultShareText({ lessonName: 'A tiny story', wpm: 0, accuracy: 100, stars: 0 })
  assert.equal(text, 'I cleared A tiny story on Rugo with 0 WPM and 100% accuracy. 0/3 stars.')
})

test('inviteLink uses a valid public handle or the app home', () => {
  assert.equal(inviteLink('https://rugo.example/', 'Alice_1'), 'https://rugo.example/u/alice_1')
  assert.equal(inviteLink('https://rugo.example', 'bad handle'), 'https://rugo.example/')
  assert.equal(inviteLink('https://rugo.example', null), 'https://rugo.example/')
  assert.equal(normalizeHandle('  ALICE_1 '), 'alice_1')
  assert.equal(normalizeHandle('ab'), null)
})

test('cached handle is validated and tolerates storage failures', () => {
  const { storage } = memoryStorage()
  assert.equal(readCachedHandle(storage), null)
  assert.equal(writeCachedHandle('Alice_1', storage), true)
  assert.equal(readCachedHandle(storage), 'alice_1')
  assert.equal(writeCachedHandle('bad handle', storage), false)
  assert.equal(readCachedHandle(storage), 'alice_1')
  const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  assert.equal(readCachedHandle(broken), null)
  assert.equal(writeCachedHandle('alice_1', broken), false)
})

test('copyText reports success and failure', async () => {
  let copied = ''
  assert.equal(await copyText('hello', { writeText: async text => { copied = text } }), true)
  assert.equal(copied, 'hello')
  assert.equal(await copyText('hello', { writeText: async () => { throw new Error('denied') } }), false)
  assert.equal(await copyText('hello', undefined), false)
})

test('shareResult prefers the native share sheet and falls back to copy', async () => {
  let shared = ''
  const nav = { share: async data => { shared = data.text || '' } }
  assert.equal(await shareResult('result text', nav), 'shared')
  assert.equal(shared, 'result text')

  const cancel = { share: async () => { throw Object.assign(new Error('cancel'), { name: 'AbortError' }) } }
  assert.equal(await shareResult('result text', cancel), 'cancelled')

  const broken = { share: async () => { throw new Error('no share') } }
  let copied = ''
  assert.equal(await shareResult('result text', broken, { writeText: async text => { copied = text } }), 'copied')
  assert.equal(copied, 'result text')
  assert.equal(await shareResult('result text', {}, undefined), 'failed')
})

test('invites on a shared device use only this account’s public handle', async t => {
  const { accountStorage } = await import('../client/app/src/accountStorage.ts')
  const { cachePublicHandle, readCachedHandle } = await import('../client/app/src/share.ts')
  const map = new Map()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => map.get(key), setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key),
  } })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  cachePublicHandle('maya', { visibility: 'public', handle: 'maya' })
  assert.equal(readCachedHandle(accountStorage('maya')), 'maya')
  assert.equal(readCachedHandle(accountStorage('kai')), null)
  cachePublicHandle('maya', { visibility: 'private', handle: 'maya' })
  assert.equal(readCachedHandle(accountStorage('maya')), null)
})
