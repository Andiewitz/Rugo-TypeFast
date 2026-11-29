import { motion } from 'motion/react'
import { chapters, lessons, type Progress } from '../progress'
import { EASE, SPRING } from '../motion/tokens'
import './PracticePage.css'

export function PracticePage({ progress, start }: { progress: Progress; start: (index: number) => void }) {
  const available = Math.min(progress.completed + 1, lessons.length)
  return <main className="activity"><motion.section className="activity-card practice-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
    <h1>Practice</h1>
    <p>Choose an unlocked lesson to build confidence. Replays count towards your daily practice.</p>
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
