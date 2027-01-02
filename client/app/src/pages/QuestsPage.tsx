import { nextUtcMidnight } from '../dayBoundary'
import type { SyncState } from '../dailyLoop.ts'
import { motion } from 'motion/react'
import { Coach } from '../components/coach/Coach'
import { Icon } from '../components/Icon'
import { EASE, SPRING } from '../motion/tokens'
import type { Progress } from '../progress'
import { dailyQuests, questHint, nextQuest, questSummary, type QuestId } from '../quests.ts'
import './QuestsPage.css'

const QUEST_ICONS: Record<QuestId, 'star' | 'bolt' | 'fire' | 'target'> = {
  'first-lesson': 'star',
  'three-lessons': 'bolt',
  speed: 'fire',
  focus: 'target',
}

export function QuestsPage({ syncState, progress, signedIn, signIn, startLesson, openLeagues }: {
  syncState: SyncState
  progress: Progress
  signedIn: boolean
  signIn: () => void
  startLesson: () => void
  openLeagues: () => void
}) {
  const quests = dailyQuests(progress)
  const summary = questSummary(quests)
  const next = nextQuest(quests)

  return <main className="activity quests-page">
    <motion.section className="activity-card quests-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
      <header className="quests-head">
        <span className="league-eyebrow"><Icon name="target" size={16}/> Resets at {nextUtcMidnight().toLocaleTimeString([], { hour:'numeric', minute:'2-digit' })} local · Midnight UTC</span>
        <h1>Today’s quests</h1>
      </header>
      <section className="quest-focus" aria-labelledby="quest-current">
        <div>
          <span className="quest-counter">{summary.done} of {summary.total} complete</span>
          <h2 id="quest-current">{next ? next.title : 'You did it!'}</h2>
          <p>{next?.id === 'focus' && 'Optional 10-minute challenge · '}{next ? questHint(next, progress) : 'All four quests finished. A fresh set arrives at midnight UTC.'}</p>
          <button className="primary-button" type="button" onClick={signedIn ? startLesson : signIn}>
            {!signedIn ? 'Log in or sign up' : next ? 'Start a lesson' : 'Practice more'}
          </button>
        </div>
        <Coach mood={next ? 'encourage' : 'celebrate'}/>
      </section>
      {syncState !== 'confirmed' && <p className="quest-saving" role="status">
        {syncState === 'rejected' ? 'A lesson was declined. Retry the save below.' :
          syncState === 'throttled' ? 'Taking a short break before syncing again.' : syncState === 'unauthorized' ? 'Log in again to confirm progress.' : syncState === 'saving' ? 'Saving your progress…' : 'Progress is pending until you reconnect.'}
      </p>}

      <div className="quests-list">
        {quests.filter(quest => quest !== next).sort((a, b) => Number(a.done) - Number(b.done)).map((quest, index) => <motion.article
          className={`quest-card ${quest.done ? 'is-done' : ''}`}
          key={quest.id}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...SPRING.soft, delay: Math.min(index * 0.05, 0.25) }}
        >
          <span className="quest-icon" aria-hidden="true"><Icon name={QUEST_ICONS[quest.id]} size={24}/></span>
          <div className="quest-body">
            <div className="quest-title-row">
              <h2>{quest.title}</h2>
              {quest.done && <span className="quest-done"><Icon name="check" size={14}/> Done</span>}
            </div>
            <p>{quest.id === 'focus' ? 'Optional challenge · ' : ''}{quest.detail}</p>
            <div className="quest-progress-row">
              <div className="quest-track" role="progressbar" aria-label={`${quest.title} progress`} aria-valuenow={Math.round(quest.percent)} aria-valuemin={0} aria-valuemax={100}>
                <motion.div className="quest-fill" initial={{ scaleX: 0 }} animate={{ scaleX: quest.percent / 100 }} transition={SPRING.soft} style={{ transformOrigin: 'left center' }}/>
              </div>
              <span className="quest-value">{quest.valueLabel}</span>
            </div>
          </div>
        </motion.article>)}
      </div>

      <footer className="quests-actions">
        <button className="quests-secondary-button" type="button" onClick={openLeagues}>View daily league</button>
      </footer>
    </motion.section>
  </main>
}
