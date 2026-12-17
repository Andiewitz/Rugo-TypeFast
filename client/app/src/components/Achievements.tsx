import { motion } from 'motion/react'
import { Icon } from './Icon'
import { SPRING } from '../motion/tokens'
import { achievementSummary, achievementsFor, nextAchievement, type AchievementInput } from '../achievements.ts'
import './Achievements.css'

export function Achievements({ input }: { input: AchievementInput }) {
  const all = achievementsFor(input)
  const summary = achievementSummary(input)
  return <section className="achievements" aria-labelledby="achievements-title">
    <header className="achievements-head">
      <div>
        <span className="achievements-eyebrow">Milestones</span>
        <h2 id="achievements-title">Achievements</h2>
        <p>Every badge comes from your real progress. No extra rewards, just proof of the work.</p>
      </div>
      <div className={`achievements-summary ${summary.earned === summary.total ? 'is-complete' : ''}`} aria-label={`${summary.earned} of ${summary.total} achievements earned`}>
        <strong>{summary.earned} / {summary.total}</strong>
        <span>Earned</span>
      </div>
    </header>
    <div className="achievements-grid">
      {all.map((achievement, index) => <motion.article
        key={achievement.id}
        className={`achievement-card ${achievement.earned ? 'is-earned' : 'is-locked'}`}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...SPRING.soft, delay: Math.min(index * 0.02, 0.2) }}
      >
        <span className="achievement-icon" aria-hidden="true"><Icon name={achievement.icon} size={22}/></span>
        <div className="achievement-body">
          <div className="achievement-title-row">
            <h3>{achievement.title}</h3>
            {achievement.earned && <span className="achievement-earned"><Icon name="check" size={12}/> Earned</span>}
          </div>
          <p>{achievement.detail}</p>
          <div className="achievement-progress-row">
            <div className="achievement-track" role="progressbar" aria-label={`${achievement.title} progress`} aria-valuenow={Math.round(achievement.percent)} aria-valuemin={0} aria-valuemax={100}>
              <motion.div className="achievement-fill" initial={{ scaleX: 0 }} animate={{ scaleX: achievement.percent / 100 }} transition={SPRING.soft} style={{ transformOrigin: 'left center' }}/>
            </div>
            <span className="achievement-value">{achievement.progressLabel}</span>
          </div>
        </div>
      </motion.article>)}
    </div>
  </section>
}

export function NextAchievementCard({ input }: { input: AchievementInput }) {
  const next = nextAchievement(input)
  if (!next) return <section className="card next-achievement is-complete" aria-label="Achievements complete">
    <span className="next-achievement-icon" aria-hidden="true"><Icon name="trophy" size={22}/></span>
    <div>
      <h2>All milestones earned</h2>
      <p>Every achievement is yours. Keep practicing to hold your speed and streak.</p>
    </div>
  </section>
  return <section className="card next-achievement" aria-label="Next achievement">
    <span className="next-achievement-icon" aria-hidden="true"><Icon name={next.icon} size={22}/></span>
    <div className="next-achievement-body">
      <span className="next-achievement-eyebrow">Next milestone</span>
      <h2>{next.title}</h2>
      <p>{next.detail} · {next.progressLabel}</p>
      <div className="achievement-track" role="progressbar" aria-label={`${next.title} progress`} aria-valuenow={Math.round(next.percent)} aria-valuemin={0} aria-valuemax={100}>
        <div className="achievement-fill" style={{ width: `${next.percent}%` }}/>
      </div>
    </div>
  </section>
}
