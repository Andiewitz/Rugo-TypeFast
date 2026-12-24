import type { DailyLeague } from './league.ts'
import type { RugoMood } from './components/mascot/expressions.ts'

type Finish = { day: string; rank: number }
export type Movement = { mood: RugoMood; label: string }

export function compareStanding(previous: Finish | undefined, { day, me }: DailyLeague): Movement {
  if (!me.opted_in) return { mood: 'curious', label: '' }
  if (!me.rank) return { mood: me.lessons ? 'thinking' : 'happy', label: '' }
  const sameDay = previous?.day === day
  const change = sameDay && previous.rank ? previous.rank - me.rank : 0
  if (change > 0) return { mood: 'celebrate', label: `Up ${change} ${change === 1 ? 'place' : 'places'}` }
  if (change < 0) return { mood: 'encourage', label: `Down ${-change} ${change === -1 ? 'place' : 'places'}` }
  if (me.rank === 1) return { mood: 'celebrate', label: 'In the lead' }
  if (sameDay && !previous.rank) return { mood: 'celebrate', label: 'On the board!' }
  return { mood: me.rank <= 3 ? 'proud' : 'encourage', label: '' }
}

// A tab-local comparison, never persisted or used to decide a rank.
const lastSeen = new Map<string, Finish>()
export function observeStanding(userId: string, board: DailyLeague): Movement {
  const reaction = compareStanding(lastSeen.get(userId), board)
  if (board.me.opted_in) lastSeen.set(userId, { day: board.day, rank: board.me.rank })
  else lastSeen.delete(userId)
  return reaction
}
