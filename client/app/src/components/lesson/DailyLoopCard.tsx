import { motion } from 'motion/react'
import { Icon } from '../Icon'
import { SPRING } from '../../motion/tokens'
import type { DailyLoopSummary } from '../../dailyLoop.ts'
import './DailyLoopCard.css'

export function DailyLoopCard({ daily, onOpenQuests, onOpenLeagues }: {
  daily: DailyLoopSummary
  onOpenQuests?: () => void
  onOpenLeagues?: () => void
}) {
  const questPercent = daily.questsTotal > 0 ? daily.questsDone / daily.questsTotal * 100 : 0
  const earned = daily.newQuests
  const questLabel = daily.sync !== 'confirmed' ? 'Awaiting sync'
    : earned.length ? `Completed · ${earned.join(', ')}`
    : daily.allQuestsDone ? 'All done!' : `Next · ${daily.nextQuestTitle}`
  return <section className="daily-loop-card" aria-label="Your daily progress">
    <button type="button" onClick={onOpenQuests}>
      <strong><Icon name="target" size={17}/> Quests · {daily.questsDone}/{daily.questsTotal}</strong>
      <span aria-live="polite">{questLabel}</span>
      <span className="daily-loop-track">
        <motion.span className="daily-loop-fill" initial={{ scaleX: 0 }} animate={{ scaleX: questPercent / 100 }} transition={SPRING.soft}/>
      </span>
    </button>
    <button type="button" onClick={onOpenLeagues}>
      <strong><Icon name="trophy" size={17}/> Daily league{daily.leagueRank ? ` · #${daily.leagueRank}` : ''}</strong>
      <span aria-live="polite">{daily.movement || (daily.leagueRank ? 'View standings' : daily.leagueMessage)}</span>
    </button>
    <div><Icon name="fire" size={16}/> {daily.streak} day streak · {daily.streakMessage}</div>
  </section>
}
