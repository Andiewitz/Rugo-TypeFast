import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { arrange } from '../client/app/src/sound/arrangement.ts'
import { names } from '../client/app/src/components/coach/cast.ts'
import { greetingExpressions } from '../client/app/src/components/mascot/expressions.ts'

function score(cue, selected = 'Rugo') {
  const notes = []
  arrange(cue, selected, (voice, at, pitch, gain, duration) => {
    notes.push({ voice, at, pitch, gain, end: at + duration })
  })
  return notes
}

test('a preview follows the highlighted coach and the confirmation answers it', () => {
  const previews = names.map(coach => score({ kind: 'greet', coach }))
  assert.equal(new Set(previews.map(notes => JSON.stringify(notes))).size, names.length)
  for (const coach of names) {
    const greeting = score({ kind: 'greet', coach })
    assert.deepEqual(score({ kind: 'greet', coach }, 'Dai'), greeting)
    assert.notDeepEqual(score({ kind: 'join', coach }), greeting)
    const reactions = greetingExpressions.map(({ mood }) => score({ kind: 'greet', coach, mood }))
    assert.equal(new Set(reactions.map(notes => JSON.stringify(notes))).size, reactions.length)
    for (const notes of reactions) {
      assert.equal(notes[0].at, 0)
      assert.ok(notes.every(n => n.end <= .88 && n.gain > 0 && n.gain < .3))
    }
  }
})

test('a round starts with the chosen motif, lands with the animation and reserves the ending for success', () => {
  for (const coach of names) {
    const greeting = score({ kind: 'greet', coach })
    const round = score('cheer', coach)
    const finish = score('success', coach)
    assert.deepEqual(round.slice(0, greeting.length), greeting)
    assert.deepEqual(finish.slice(0, greeting.length), greeting)
    for (const notes of [round, finish, score('launch', coach)]) {
      assert.ok(notes.some(note => note.at === .39))
      assert.ok(notes.some(note => note.voice === 'cajon' && note.at === .635))
    }
    assert.ok(round.every(note => note.end < 1))
    assert.ok(finish.some(note => note.at > 1))
  }
})
