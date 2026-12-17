import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  KEYBOARD_LAYOUTS,
  KEYBOARD_LAYOUT_IDS,
  fingerForKey,
  layoutFor,
  readKeyboardLayout,
  writeKeyboardLayout,
} from '../client/app/src/keyboardLayouts.ts'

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

test('all three keyboard layouts are defined with rows and home keys', () => {
  assert.deepEqual(KEYBOARD_LAYOUT_IDS, ['qwerty', 'dvorak', 'colemak'])
  for (const id of KEYBOARD_LAYOUT_IDS) {
    const layout = KEYBOARD_LAYOUTS[id]
    assert.equal(layout.id, id)
    assert.equal(layout.rows.length, 4)
    assert.ok(layout.homeKeys.length > 0)
    assert.equal(layoutFor(id), layout)
  }
  assert.equal(layoutFor('unknown'), KEYBOARD_LAYOUTS.qwerty)
})

test('keyboard layout setting round-trips and falls back to QWERTY', () => {
  const { storage } = memoryStorage()
  assert.equal(readKeyboardLayout(storage), 'qwerty')
  assert.equal(writeKeyboardLayout('dvorak', storage), true)
  assert.equal(readKeyboardLayout(storage), 'dvorak')
  assert.equal(writeKeyboardLayout('colemak', storage), true)
  assert.equal(readKeyboardLayout(storage), 'colemak')
  storage.setItem('rugo-keyboard-layout-v1', 'nonsense')
  assert.equal(readKeyboardLayout(storage), 'qwerty')
  assert.equal(writeKeyboardLayout('nonsense', storage), false)
  const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  assert.equal(readKeyboardLayout(broken), 'qwerty')
  assert.equal(writeKeyboardLayout('dvorak', broken), false)
})

test('fingerForKey follows the physical row of each layout', () => {
  assert.equal(fingerForKey('a', 'qwerty'), 'left pinky')
  assert.equal(fingerForKey('f', 'qwerty'), 'left index finger')
  assert.equal(fingerForKey('j', 'qwerty'), 'right index finger')
  assert.equal(fingerForKey(' ', 'qwerty'), 'thumb')
  assert.equal(fingerForKey('u', 'dvorak'), 'left index finger')
  assert.equal(fingerForKey(';', 'dvorak'), 'left pinky')
  assert.equal(fingerForKey('q', 'dvorak'), 'left ring finger')
  assert.equal(fingerForKey('a', 'colemak'), 'left pinky')
  assert.equal(fingerForKey('n', 'colemak'), 'right index finger')
  assert.equal(fingerForKey('?', 'qwerty'), 'find the next key')
})
