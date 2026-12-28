export type QuestId = 'first-lesson' | 'three-lessons' | 'speed' | 'focus'

export type Quest = {
  id: QuestId
  title: string
  detail: string
  valueLabel: string
  percent: number
  done: boolean
}

export type QuestTotals = {
  todayLessons: number
  todaySeconds: number
  todayBest: number
}

function nonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0
}

/** Four daily quests derived from the existing UTC-day progress totals. */
export function dailyQuests(totals: QuestTotals): Quest[] {
  const lessons = nonNegative(totals.todayLessons)
  const seconds = nonNegative(totals.todaySeconds)
  const best = nonNegative(totals.todayBest)
  const minutes = Math.min(10, Math.floor(seconds / 60))
  return [
    {
      id: 'first-lesson',
      title: 'First step',
      detail: 'Finish 1 lesson today',
      valueLabel: `${Math.min(1, lessons)} / 1 lesson`,
      percent: lessons >= 1 ? 100 : 0,
      done: lessons >= 1,
    },
    {
      id: 'three-lessons',
      title: 'Daily hat trick',
      detail: 'Finish 3 lessons today',
      valueLabel: `${Math.min(3, lessons)} / 3 lessons`,
      percent: Math.min(100, lessons / 3 * 100),
      done: lessons >= 3,
    },
    {
      id: 'speed',
      title: 'Quick fingers',
      detail: 'Reach 40 WPM in a lesson today',
      valueLabel: `${Math.min(40, Math.floor(best))} / 40 WPM`,
      percent: Math.min(100, best / 40 * 100),
      done: best >= 40,
    },
    {
      id: 'focus',
      title: 'Focus time',
      detail: 'Spend 10 minutes in completed lessons today',
      valueLabel: `${minutes} / 10 min`,
      percent: Math.min(100, seconds / 600 * 100),
      done: seconds >= 600,
    },
  ]
}

export function questSummary(quests: Quest[]): { done: number; total: number; allDone: boolean } {
  const done = quests.filter(quest => quest.done).length
  return { done, total: quests.length, allDone: quests.length > 0 && done === quests.length }
}

/** The first unfinished quest, or null when every quest is done. */
export function nextQuest(quests: Quest[]): Quest | null {
  return quests.find(quest => !quest.done) ?? null
}

export function questHint(quest: Quest, totals: QuestTotals): string {
  switch (quest.id) {
    case 'first-lesson': return 'Finish one lesson to get started.'
    case 'three-lessons': {
      const left = Math.max(0, 3 - totals.todayLessons)
      return `Finish ${left} more ${left === 1 ? 'lesson' : 'lessons'}. Replays count too!`
    }
    case 'speed': return `Reach 40 WPM in one lesson. Your best today is ${Math.floor(totals.todayBest)} WPM.`
    case 'focus': {
      const left = Math.max(0, Math.ceil(600 - totals.todaySeconds))
      const minutes = Math.floor(left / 60)
      const seconds = left % 60
      const duration = [minutes && `${minutes} min`, seconds && `${seconds} sec`].filter(Boolean).join(' ')
      return `Type for another ${duration} in completed lessons.`
    }
  }
}
