import { calculateWpm } from './components/lesson/scoring.ts'

export type SprintWord = { index: number; target: string; typed: string; edits: number; committed: boolean }

// Each word is an independent alignment. A single omitted letter must never
// shift the following words. Ties prefer the alignment with more matches.
function align(target: string, typed: string, committed: boolean) {
  if (typed === target || (!committed && target.startsWith(typed))) {
    return { edits: 0, matches: typed.length }
  }
  let row = Array.from({length: target.length + 1}, (_, edits) => ({ edits, matches: 0 }))
  for (const char of typed) {
    const next = [{ edits: row[0].edits + 1, matches: 0 }]
    for (let i = 0; i < target.length; i++) {
      const equal = target[i] === char
      const diagonal = row[i]
      let edits = diagonal.edits + Number(!equal)
      let matches = diagonal.matches + Number(equal)
      for (const cell of [row[i + 1], next[i]]) {
        if (cell.edits + 1 < edits || (cell.edits + 1 === edits && cell.matches > matches)) {
          edits = cell.edits + 1
          matches = cell.matches
        }
      }
      next.push({ edits, matches })
    }
    row = next
  }
  // The untyped tail of a word still in progress is free.
  return committed ? row[target.length] : row.reduce((best, cell) =>
    cell.edits < best.edits || (cell.edits === best.edits && cell.matches > best.matches) ? cell : best)
}

export function scoreWords(targets: string[], input: string) {
  const words: SprintWord[] = []
  const chunks = input.split(' ')
  let matches = 0
  let edits = 0
  let index = 0
  let extraSpace = false
  for (const [i, typed] of chunks.entries()) {
    const committed = i < chunks.length - 1
    const target = targets[index] ?? ''
    if (committed && !typed) {
      edits++
      extraSpace = true
      continue
    }
    const joined = targets[index + 1] && typed === target + targets[index + 1]
    const expected = joined ? target + ' ' + targets[index + 1] : target
    const score = align(expected, typed, committed)
    words.push({ index, target: expected, typed, edits: score.edits, committed })
    matches += score.matches
    edits += score.edits
    if (committed) {
      index += joined ? 2 : 1
      if (index < targets.length) matches++
      else edits++
    }
  }
  const current = words.at(-1)!
  const cursor = current.index + Number(current.target.includes(' '))
  const offset = current.typed.length - (cursor === current.index ? 0 : targets[current.index].length)
  const total = matches + edits
  return { words, matches, edits, extraSpace, cursor, offset,
    match: total ? Math.round(100 * matches / total) : 0 }
}

export function sprintSpeed(matches: number, elapsedMs: number) {
  return elapsedMs < 5000 ? null : calculateWpm(matches, elapsedMs)
}

// Only recommend a pair if it was missed in at least two different words.
// Never persist attempts, individual mistakes, or free-form input.
export function sprintDrill(words: SprintWord[]) {
  const missed = new Map<string, Set<string>>()
  for (const { target, typed, edits, committed } of words) {
    if (!committed || edits !== 1 || target.includes(' ') || target.length < 2) continue
    const at = [...target].findIndex((char, i) => typed[i] !== char)
    if (at < 0 || typed.length > target.length) continue
    const pair = target.slice(Math.max(0, at - 1), Math.max(2, at + 1))
    const examples = missed.get(pair) ?? new Set<string>()
    examples.add(target)
    if (examples.size >= 2) return { pair, text: [...examples, ...examples].join(' ') }
    missed.set(pair, examples)
  }
  return null
}
