import { lessons } from './curriculum.ts'
import { levelKey } from './progressMerge.ts'
import { ROUNDS_PER_LEVEL, type CourseLesson } from './components/lesson/rounds.ts'

export type LessonMeta = Pick<CourseLesson, 'chapterIndex' | 'levelIndex' | 'name' | 'minWpm' | 'maxMistakes' | 'caseSensitive'>
export type ServerLesson = LessonMeta & { rounds: string[] }

function validLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Accept rules and text as one unit. Mixing editions or levels can give
 * credit for a different exercise than the one the learner completed. */
export function parseLesson(data: unknown, edition: string, index: number): ServerLesson | null {
  const expected = lessons[index]
  if (!expected || !data || typeof data !== 'object') return null
  const lesson = data as Record<string, unknown>
  if (lesson.edition_id !== edition || lesson.level_key !== levelKey(index)
    || lesson.chapter_index !== expected.chapterIndex || lesson.level_index !== expected.levelIndex
    || typeof lesson.name !== 'string' || !lesson.name.trim()
    || !validLimit(lesson.min_wpm) || !validLimit(lesson.max_mistakes)
    || typeof lesson.case_sensitive !== 'boolean'
    || !Array.isArray(lesson.rounds) || lesson.rounds.length !== ROUNDS_PER_LEVEL
    || !lesson.rounds.every(text => typeof text === 'string' && text.trim())) return null

  return {
    chapterIndex: expected.chapterIndex,
    levelIndex: expected.levelIndex,
    name: lesson.name,
    minWpm: lesson.min_wpm,
    maxMistakes: lesson.max_mistakes,
    caseSensitive: lesson.case_sensitive,
    rounds: lesson.rounds,
  }
}
