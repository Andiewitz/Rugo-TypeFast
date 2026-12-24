import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { canApplyEdit } from '../client/app/src/components/lesson/edits.ts'

test('correct typing can advance', () => assert.equal(canApplyEdit('f', 'ff', 'fff'), true))
test('a mistake must be corrected before appending', () => assert.equal(canApplyEdit('fx', 'fxf', 'fff'), false))
test('backspace and replacement can correct a mistake', () => {
  assert.equal(canApplyEdit('fx', 'f', 'fff'), true)
  assert.equal(canApplyEdit('fx', 'ff', 'fff'), true)
})

import { alignCaret } from '../client/app/src/components/lesson/edits.ts'

test('the native insertion point follows the exercise even after selecting text', () => {
  const calls = []
  const field = { value: 'add gas', selectionStart: 0, selectionEnd: 3,
    setSelectionRange: (...args) => calls.push(args) }
  alignCaret(field)
  assert.deepEqual(calls, [[7, 7]])
  alignCaret({ ...field, selectionStart: 7, selectionEnd: 7 })
  assert.equal(calls.length, 1)
})
