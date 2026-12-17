import { motion } from 'motion/react'
import { chapters, lessons, type Progress } from '../progress'
import { EASE, SPRING } from '../motion/tokens'
import { describeKey } from '../components/lesson/mistakes'
import type { WeakKey } from '../components/lesson/adaptive'
import './PracticePage.css'

export function PracticePage({ progress, start, weakKeys, startAdaptive }: { progress: Progress; start: (index: number) => void; weakKeys: WeakKey[]; startAdaptive: () => void }) {
  const available = Math.min(progress.completed + 1, lessons.length)
  return <main className="activity"><motion.section className="activity-card practice-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
    <h1>Practice</h1>
    <p>Choose an unlocked lesson to build confidence. Replays count towards your daily practice.</p>
    <div className="practice-smart">
      <div>
        <h2>Smart practice</h2>
        {weakKeys.length > 0
          ? <p>Rugo builds 10 rounds from the keys you miss most.</p>
          : <p>Finish one lesson so Rugo can find the keys you miss most.</p>}
        {weakKeys.length > 0 && <ul className="practice-weak-keys">{weakKeys.map(({ key, errors }) => <li key={key}><strong>{describeKey(key)}</strong><small>{errors} {errors === 1 ? 'miss' : 'misses'}</small></li>)}</ul>}
      </div>
      <button type="button" className="practice-smart-start" disabled={weakKeys.length === 0} onClick={startAdaptive}>Start smart practice</button>
    </div>
    <div className="practice-list">{lessons.slice(0, available).map((lesson, index) => <motion.button
      type="button"
      key={`${lesson.chapterIndex}-${lesson.levelIndex}`}
      onClick={() => start(index)}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay: Math.min(index * .03, .3) }}
      whileHover={{ y: -2 }}
      whileTap={{ scale: .99 }}
    >
      <span><strong>{lesson.name}</strong><small>Chapter {lesson.chapterIndex + 1} · {chapters[lesson.chapterIndex].title} · {index < progress.completed && !progress.unearnedLevels.includes(index) ? 'Practice again' : 'Continue learning'}</small></span>
      <span aria-hidden="true">→</span>
    </motion.button>)}</div>
  </motion.section></main>
}
