// Short, lowercase clauses keep the difficulty comparable. Each combination
// occurs once. Every block uses all openings and endings before reusing one.
const openings = [
  'the sun is rising', 'a little fox runs', 'a clear river flows', 'the morning mist lifts',
  'a tiny bird sings', 'the wild grass bends', 'a bright kite flies', 'a quiet rain falls',
  'the old train stops', 'a green frog jumps', 'the moon shines', 'a small boat drifts',
  'a warm wind blows', 'the last light fades', 'a soft cloud floats', 'a silver fish leaps',
]
const endings = [
  'near the wooden bridge', 'by the edge of town', 'under the quiet stars', 'beside the old mill',
  'just beyond the hills', 'where the trails meet', 'in the yellow light', 'close to the shore',
  'as the seasons change', 'where the river turns', 'in the cool air', 'at the end of the day',
  'near the rocky island', 'when the sky is clear', 'in the summer heat', 'as we head for home',
]

export function sprintPassage(seed: number) {
  let state = seed
  function shuffled(values: string[]) {
    const result = [...values]
    for (let i = result.length - 1; i > 0; i--) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      const j = Math.floor(state / 4294967296 * (i + 1))
      ;[result[i], result[j]] = [result[j], result[i]]
    }
    return result
  }
  const starts = shuffled(openings)
  const ends = shuffled(endings)
  return ends.flatMap((_, cycle) => starts.map((start, i) =>
    start + ' ' + ends[(i + cycle) % ends.length]))
}

export type SprintHistory = { best: number; last: number | null }
const key = (userId?: string) => 'rugo-sprint-v2-' + (userId || 'guest')

export function sprintHistory(userId?: string): SprintHistory {
  try {
    const data = JSON.parse(localStorage.getItem(key(userId)) ?? 'null')
    if (Number.isSafeInteger(data?.best) && Number.isSafeInteger(data.last)
      && data.last >= 0 && data.best >= data.last) return { best: data.best, last: data.last }
  } catch { /* storage may be disabled */ }
  return { best: 0, last: null }
}

export function saveSprint(wpm: number, userId?: string) {
  try {
    const best = Math.max(wpm, sprintHistory(userId).best)
    localStorage.setItem(key(userId), JSON.stringify({ best, last: wpm }))
    return true
  } catch {
    return false
  }
}
