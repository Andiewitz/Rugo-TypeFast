import { useState } from 'react'
import { motion } from 'motion/react'
import { chapters, lessons, type Progress } from '../progress'
import { EASE, SPRING } from '../motion/tokens'
import { CustomPractice } from '../components/CustomPractice'
import type { KeyboardLayoutId } from '../keyboardLayouts.ts'
import './PracticePage.css'

export function PracticePage({ resume, active, progress, start, openSprint, keyboardLayout }: { resume: (index: number) => number | undefined; active: number; progress: Progress; start: (index: number) => void; openSprint?: () => void; keyboardLayout?: KeyboardLayoutId }) {
  const [custom, setCustom] = useState(false)
  const available = lessons.map((_, i) => i).filter(i => i <= progress.completed && i !== active)
  available.unshift(active)
  if (custom) return <CustomPractice keyboardLayout={keyboardLayout} onBack={() => setCustom(false)}/>
  return <main className="activity"><motion.section className="activity-card practice-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
    <h1>Practice studio</h1>
    <p>Race the clock or bring your own words.</p>
    <div className="practice-tools">
      {openSprint && <div className="practice-sprint">
        <div><strong>60-second sprint</strong><span>Build speed with a timed passage.</span></div>
        <button type="button" onClick={openSprint}>Start sprint</button>
      </div>}
      <div className="practice-custom">
        <div><strong>Custom text</strong><span>Practice your own sentence, paragraph, or code.</span></div>
        <button type="button" onClick={() => setCustom(true)}>Open custom text</button>
      </div>
    </div>
    <h2>Course practice</h2>
    <p>These lessons count toward your daily goal.</p>
    <div className="practice-list">{available.map((index, order) => {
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
      <span><strong>{lesson.name}</strong><small>Chapter {lesson.chapterIndex + 1} · {chapters[lesson.chapterIndex].title} · {round ? `Resume round ${round}` : index < progress.completed && !progress.unearnedLevels.includes(index) ? 'Practice again' : index === active ? 'Continue learning' : 'Earlier lesson'}</small></span>
      <span aria-hidden="true">→</span>
    </motion.button>})}</div>
  </motion.section></main>
}
