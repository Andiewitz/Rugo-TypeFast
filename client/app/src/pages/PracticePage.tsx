import { useState } from 'react'
import { sprintHistory } from '../sprintPassages'
import { Icon } from '../components/Icon'
import { motion } from 'motion/react'
import { chapters, lessons, type Progress } from '../progress'
import { EASE, SPRING } from '../motion/tokens'
import './PracticePage.css'

export function PracticePage({ recent, userId, resume, active, progress, start, openSprint, openCustom }: { recent: number | null; userId: string; resume: (index: number) => number | undefined; active: number; progress: Progress; start: (index: number) => void; openSprint?: () => void; openCustom: () => void }) {
  const available = lessons.map((_, i) => i).filter(i => i <= progress.completed && i !== active)
  available.unshift(active)
  const [filter, setFilter] = useState(-1)
  const { best, last } = sprintHistory(userId)
  const visible = available.filter(i => i !== recent && (filter < 0 || lessons[i].chapterIndex === filter))
  const filters = [...new Set(available.map(i => lessons[i].chapterIndex))]
  return <main className="activity"><motion.section className="activity-card practice-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
    <h1>Practice studio</h1>
    {recent !== null && <button className="continue-run" data-practice={recent} onClick={() => start(recent)}>
      <span>{lessons[recent].name} · Saved on this device</span>
      <strong>Resume round {resume(recent)} of 10 →</strong>
    </button>}
    <p>Free practice · No sign-in, XP or lesson minutes.</p>
    <div className="practice-tools">
      {openSprint && <div className="practice-sprint">
        <div><Icon name="bolt" size={30}/><strong>60-second sprint</strong>
          <span>{last === null ? 'Set a baseline for your speed.' : 'Best on this device · ' + best + ' WPM'}</span></div>
        <button type="button" onClick={openSprint}>Start sprint</button>
      </div>}
      <div className="practice-custom">
        <div><Icon name="keyboard" size={30}/><strong>Custom text</strong><span>Untimed · Bring 20–600 characters of text or code.</span></div>
        <button type="button" onClick={openCustom}>Open custom text</button>
      </div>
    </div>
    <h2>Course practice</h2>
    <p>{userId ? 'Completed lessons and replays count toward your daily lesson goal.' : 'Sign up to start a lesson and earn credit toward your goal.'}</p>
    {filters.length > 1 && <select className="practice-filter" aria-label="Filter course practice" value={filter} onChange={e => setFilter(Number(e.target.value))}>
      <option value={-1}>All available chapters</option>
      {filters.map(i => <option key={i} value={i}>{i+1} · {chapters[i].title}</option>)}
    </select>}
    <div className="practice-list">{visible.map((index, order) => {
      const lesson = lessons[index]
      const round = resume(index)
      return <motion.button data-practice={index}
      type="button"
      key={`${lesson.chapterIndex}-${lesson.levelIndex}`}
      onClick={() => start(index)}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay: Math.min(order * .03, .3) }}
      whileHover={{ y: -2 }}
      whileTap={{ scale: .99 }}
    >
      <span><strong>{lesson.name}</strong><small>Chapter {lesson.chapterIndex + 1} · {chapters[lesson.chapterIndex].title} · {!userId ? 'Sign up to start' : round ? `Resume round ${round}` : index < progress.completed && !progress.unearnedLevels.includes(index) ? 'Practice again' : index === active ? 'Continue learning' : 'Earlier lesson'}</small></span>
      <span aria-hidden="true">→</span>
    </motion.button>})}</div>
  </motion.section></main>
}
