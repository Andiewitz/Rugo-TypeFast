import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FRIENDS_KEY, MAX_FRIENDS, addFriend, friendStandings, friendSummary, normalizeFriendHandle, readFriends, removeFriend, writeFriends } from '../client/app/src/friends.ts'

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

const entries = [
  { rank: 1, handle: 'alice_1', display_name: 'Alice', avatar_url: '', lessons: 4, xp: 40, best_wpm: 62 },
  { rank: 2, handle: 'bob_2', display_name: 'Bob', avatar_url: '', lessons: 3, xp: 30, best_wpm: 55 },
  { rank: 3, handle: 'cara_3', display_name: 'Cara', avatar_url: '', lessons: 2, xp: 20, best_wpm: 48 },
]

test('friend handles normalize and validate', () => {
  assert.equal(normalizeFriendHandle('  @Alice_1 '), 'alice_1')
  assert.equal(normalizeFriendHandle('ab'), null)
  assert.equal(normalizeFriendHandle('bad handle'), null)
  assert.equal(normalizeFriendHandle(''), null)
})

test('friends are stored, deduplicated, and capped', () => {
  const { storage } = memoryStorage()
  assert.deepEqual(readFriends(storage), [])
  assert.equal(addFriend('@Alice_1', storage).error, null)
  assert.deepEqual(readFriends(storage), ['alice_1'])
  assert.equal(addFriend('alice_1', storage).error, 'That friend is already on your list.')
  assert.match(addFriend('bad handle', storage).error, /Enter a handle/)
  for (let i = 2; i <= MAX_FRIENDS; i++) assert.equal(addFriend(`friend_${i}`, storage).error, null)
  assert.match(addFriend('friend_99', storage).error, /up to 8 friends/)
  assert.equal(readFriends(storage).length, MAX_FRIENDS)
  assert.deepEqual(removeFriend('FRIEND_2', storage).includes('friend_2'), false)
  assert.equal(writeFriends(['x', 'alice_1', 'alice_1'], storage), true)
  assert.deepEqual(readFriends(storage), ['alice_1'])
  storage.setItem(FRIENDS_KEY, '{bad')
  assert.deepEqual(readFriends(storage), [])
})

test('friendStandings filters the board and keeps its order', () => {
  assert.deepEqual(friendStandings(entries, ['cara_3', 'alice_1']).map(entry => entry.handle), ['alice_1', 'cara_3'])
  assert.deepEqual(friendStandings(entries, []), [])
  assert.deepEqual(friendStandings(entries, ['nobody_here']), [])
})

test('friendSummary counts friends on the board and explains the top-20 limit', () => {
  assert.match(friendSummary(entries, []).message, /Add a friend/)
  assert.match(friendSummary(entries, ['nobody_here']).message, /top 20/)
  assert.deepEqual(friendSummary(entries, ['alice_1', 'bob_2', 'nobody_here']), { count: 3, onBoard: 2, message: "2 of 3 friends on today's board." })
})

test('shared handles need explicit import and stay isolated between accounts', async () => {
  const { accountStorage } = await import('../client/app/src/accountStorage.ts')
  const { importWatchlist } = await import('../client/app/src/friends.ts')
  const { storage } = memoryStorage()
  const maya = accountStorage('maya', storage)
  const kai = accountStorage('kai', storage)
  writeFriends(['maya', 'kai', 'lee'], storage)
  assert.deepEqual(readFriends(maya), [])
  addFriend('eli', maya)
  assert.deepEqual(importWatchlist(maya, storage, 'maya').friends, ['eli', 'kai', 'lee'])
  assert.deepEqual(readFriends(storage), [])
  assert.deepEqual(readFriends(kai), [])
  assert.deepEqual(readFriends(maya), ['eli', 'kai', 'lee'])
  assert.deepEqual(readFriends(accountStorage('', storage)), [])
})

test('refused storage and oversized imports preserve both lists', async () => {
  const { importWatchlist } = await import('../client/app/src/friends.ts')
  const { storage } = memoryStorage()
  const target = memoryStorage().storage
  writeFriends(['kai'], storage)
  writeFriends(Array.from({ length: 8 }, (_, i) => 'test' + i), target)
  assert.match(importWatchlist(target, storage).error, /exceeds/)
  assert.equal(readFriends(target).length, 8)
  assert.deepEqual(readFriends(storage), ['kai'])
  storage.setItem = () => { throw Error('blocked') }
  assert.match(addFriend('maya', storage).error, /storage/)
  assert.deepEqual(removeFriend('kai', storage), ['kai'])
})
