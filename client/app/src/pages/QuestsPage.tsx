import { motion } from 'motion/react'
import { Icon } from '../components/Icon'
import { EASE, SPRING } from '../motion/tokens'
import type { Progress } from '../progress'
import { dailyQuests, nextQuest, questSummary, type QuestId } from '../quests.ts'
import './QuestsPage.css'

const QUEST_ICONS: Record<QuestId, 'star' | 'bolt' | 'fire' | 'target'> = {
  'first-lesson': 'star',
  'three-lessons': 'bolt',
  speed: 'fire',
  focus: 'target',
}

export function QuestsPage({ progress, signedIn, signIn, startLesson, openLeagues }: {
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
        <div>
          <span className="quests-eyebrow">Daily quests · Resets at midnight UTC</span>
          <h1>Today&apos;s quests</h1>
          <p>Small wins that reset every day. Lessons you finish today count toward your quests.</p>
        </div>
        <div className={`quests-summary ${summary.allDone ? 'is-done' : ''}`} aria-label={`${summary.done} of ${summary.total} quests complete`}>
          <strong>{summary.done} / {summary.total}</strong>
          <span>{summary.allDone ? 'All done!' : 'Complete'}</span>
        </div>
      </header>

      {summary.allDone && <div className="quests-celebration" role="status">
        <Icon name="star" size={22}/>
        <span>All daily quests complete. Come back after midnight UTC for a fresh set.</span>
      </div>}

      {!signedIn && <div className="quests-signin" role="note">
        <p>Sign in to keep your daily quests and progress across devices.</p>
        <button className="quests-secondary-button" type="button" onClick={signIn}>Log in or sign up</button>
      </div>}

      <div className="quests-list">
        {quests.map((quest, index) => <motion.article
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
            <p>{quest.detail}</p>
            <div className="quest-progress-row">
              <div className="quest-track" role="progressbar" aria-label={`${quest.title} progress`} aria-valuenow={Math.round(quest.percent)} aria-valuemin={0} aria-valuemax={100}>
                <motion.div className="quest-fill" initial={{ scaleX: 0 }} animate={{ scaleX: quest.percent / 100 }} transition={SPRING.soft} style={{ transformOrigin: 'left center' }}/>
              </div>
              <span className="quest-value">{quest.valueLabel}</span>
            </div>
          </div>
        </motion.article>)}
      </div>

      {next && <p className="quests-next">Next up: <strong>{next.title}</strong> — {next.detail}.</p>}

      <footer className="quests-actions">
        <button className="primary-button" type="button" onClick={startLesson}>{summary.allDone ? 'Practice more' : 'Start next lesson'}</button>
        <button className="quests-secondary-button" type="button" onClick={openLeagues}>View daily league</button>
      </footer>
    </motion.section>
  </main>
}
