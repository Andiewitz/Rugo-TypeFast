import type { Progress } from './progress.ts'
import { dailyQuests, nextQuest, questSummary } from './quests.ts'
import { streakSummary } from './streak.ts'

export type LeagueSnapshot = {
  day?: string
  movement?: string
  rank: number
  optedIn: boolean
  lessons: number
}

export type DailyLoopSummary = {
  streak: number
  streakAtRisk: boolean
  streakMessage: string
  todayLessons: number
  todayBest: number
  questsDone: number
  questsTotal: number
  allQuestsDone: boolean
  nextQuestTitle: string | null
  nextQuestDetail: string | null
  leagueRank: number | null
  leagueOptedIn: boolean
  leagueMessage: string
  headline: string
  newQuests: string[]
  movement: string
  sync: SyncState
}

export type SyncState = 'throttled' | 'saving' | 'pending' | 'confirmed' | 'rejected' | 'unauthorized'

/** The daily loop after a lesson: streak, quests, and league status. */
export function dailyLoopSummary(progress: Progress, standing: LeagueSnapshot | 'checking' | 'unavailable' | null = null, now: Date = new Date(), sync: SyncState = 'confirmed', before?: Progress | null): DailyLoopSummary {
  const streak = streakSummary(progress.dates, now)
  const quests = dailyQuests(progress)
  const summary = questSummary(quests)
  const next = nextQuest(quests)
  let league = typeof standing === 'string' ? null : standing
  if (sync !== 'confirmed' || (league?.day && league.day !== progress.today)) league = null
  const optedIn = league?.optedIn ?? false
  const rank = league && Number.isFinite(league.rank) ? Math.max(0, Math.floor(league.rank)) : 0
  const leagueMessage = sync === 'rejected' ? 'Save declined. Return to the path to retry.'
    : sync === 'unauthorized' ? 'Log in again to confirm this lesson.'
    : sync === 'throttled' ? 'Too many requests. We’ll retry automatically.'
    : sync === 'pending'
    ? 'Waiting to sync. Keep this tab open and reconnect to update your rank.'
    : sync === 'saving'
    ? 'Saving your lesson…'
    : standing === 'checking'
    ? 'Lesson saved. Checking your standing…'
    : standing === 'unavailable'
    ? 'Lesson saved. Check the league later for your rank.'
    : !league
    ? 'Open the league to see where you stand today.'
    : !optedIn
      ? 'Your profile is private or leaderboard visibility is off. Turn both on in Profile settings to join.'
        : rank > 0
          ? `You are #${rank} in today's league.`
          : progress.todayLessons > 0 || (league?.lessons ?? 0) > 0
            ? 'Your profile is ready. Your rank will appear when you enter the standings.'
            : 'Finish a lesson today to enter the standings.'
  const prior = before && before.today === progress.today ? dailyQuests(before) : []
  const newQuests = before && sync === 'confirmed'
    ? quests.filter(quest => quest.done && !prior.some(old => old.id === quest.id && old.done)).map(quest => quest.title)
    : []
  const headline = summary.allDone
    ? 'All daily quests done.'
    : next
      ? `Next quest: ${next.title}.`
      : 'Daily loop complete.'
  return {
    streak: streak.current,
    streakAtRisk: streak.atRisk,
    streakMessage: sync === 'confirmed' ? streak.message : 'Streak awaiting confirmation.',
    todayLessons: progress.todayLessons,
    todayBest: progress.todayBest,
    questsDone: summary.done,
    questsTotal: summary.total,
    allQuestsDone: summary.allDone,
    nextQuestTitle: next?.title ?? null,
    nextQuestDetail: next?.detail ?? null,
    leagueRank: rank > 0 ? rank : null,
    leagueOptedIn: optedIn,
    leagueMessage,
    headline,
    newQuests,
    movement: league?.movement || '',
    sync,
  }
}
