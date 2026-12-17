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
  return <section className="daily-loop-card" aria-labelledby="daily-loop-title">
    <header className="daily-loop-head">
      <div>
        <span className="daily-loop-eyebrow">Your daily loop</span>
        <h2 id="daily-loop-title">{daily.headline}</h2>
      </div>
      <span className={`daily-loop-streak ${daily.streakAtRisk ? 'is-risk' : daily.streak > 0 ? 'is-safe' : ''}`}>
        <Icon name="fire" size={16}/> {daily.streak} day{daily.streak === 1 ? '' : 's'}
      </span>
    </header>
    <div className="daily-loop-grid">
      <div className="daily-loop-item">
        <span className="daily-loop-icon" aria-hidden="true"><Icon name="fire" size={20}/></span>
        <div>
          <strong>Streak</strong>
          <p>{daily.streakMessage}</p>
        </div>
      </div>
      <div className="daily-loop-item">
        <span className="daily-loop-icon" aria-hidden="true"><Icon name="target" size={20}/></span>
        <div>
          <strong>Quests · {daily.questsDone} / {daily.questsTotal}</strong>
          <p>{daily.allQuestsDone ? 'All daily quests complete.' : daily.nextQuestDetail || 'Keep going.'}</p>
          <div className="daily-loop-track" role="progressbar" aria-label="Daily quest progress" aria-valuenow={Math.round(questPercent)} aria-valuemin={0} aria-valuemax={100}>
            <motion.div className="daily-loop-fill" initial={{ scaleX: 0 }} animate={{ scaleX: questPercent / 100 }} transition={SPRING.soft} style={{ transformOrigin: 'left center' }}/>
          </div>
        </div>
      </div>
      <div className="daily-loop-item">
        <span className="daily-loop-icon" aria-hidden="true"><Icon name="trophy" size={20}/></span>
        <div>
          <strong>League{daily.leagueRank ? ` · #${daily.leagueRank}` : ''}</strong>
          <p>{daily.leagueMessage}</p>
        </div>
      </div>
    </div>
    {(onOpenQuests || onOpenLeagues) && <div className="daily-loop-actions">
      {onOpenQuests && <button type="button" className="daily-loop-secondary" onClick={onOpenQuests}>View quests</button>}
      {onOpenLeagues && <button type="button" className="daily-loop-secondary" onClick={onOpenLeagues}>View league</button>}
    </div>}
  </section>
}
