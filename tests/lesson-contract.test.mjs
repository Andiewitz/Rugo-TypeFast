import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { parseLesson } from '../client/app/src/courseLesson.ts'

const lesson = {
  edition_id: 'typing-v4', level_key: 'c1l2', chapter_index: 0, level_index: 1,
  name: 'Reach', min_wpm: 16, max_mistakes: 0, case_sensitive: true,
  rounds: Array.from({ length: 10 }, (_, index) => `text ${index} `),
}

test('course response preserves exact typing text and zero allowed mistakes', () => {
  assert.deepEqual(parseLesson(lesson, 'typing-v4', 1), {
    name: 'Reach', chapterIndex: 0, levelIndex: 1, minWpm: 16, maxMistakes: 0,
    caseSensitive: true, rounds: lesson.rounds,
  })
})

test('unrelated, incomplete or unplayable lessons fall back as a unit', () => {
  for (const patch of [
    { edition_id: 'typing-old' }, { level_key: 'c1l1' }, { chapter_index: 1 }, { level_index: 2 },
    { name: ' ' }, { min_wpm: -1 }, { max_mistakes: 1.5 }, { case_sensitive: 'true' },
    { rounds: lesson.rounds.slice(1) }, { rounds: [...lesson.rounds.slice(1), null] },
    { rounds: [...lesson.rounds.slice(1), '   '] },
  ]) {
    assert.equal(parseLesson({ ...lesson, ...patch }, 'typing-v4', 1), null, JSON.stringify(patch))
  }
})
