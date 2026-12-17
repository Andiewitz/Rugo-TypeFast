import { useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { chapters, lessons, LEVELS_PER_CHAPTER } from '../curriculum'
import { Mascot } from './Mascot'
import { LevelNode } from './LevelNode'
import { greetingExpressions } from './mascot/expressions'
import { useSound } from '../sound/SoundProvider'
import { DUR, EASE, SPRING } from '../motion/tokens'
import './LearningPath.css'

export function LearningPath({ completed, stars, unearnedLevels, justCleared, start, hasLegacy, onboarding }: { completed: number; stars: number[]; unearnedLevels: number[]; justCleared: number | null; start: (index: number) => void; hasLegacy: boolean; onboarding?: ReactNode }) {
  const { play } = useSound()
  const [expressionIndex, setExpressionIndex] = useState(0)
  const expression = greetingExpressions[expressionIndex]
  const [offsets] = useState(() => lessons.map(() => Math.round((Math.random() * 2 - 1) * 65)))
  const [hoveringLevel, setHoveringLevel] = useState(false)
  const mascotMood = justCleared !== null ? 'celebrate' : hoveringLevel ? 'curious' : expression.mood
  return <main id="learn" className="learning"><div className="path chapter-path">
    {hasLegacy && <p className="course-migration-note">The course now has more levels. Your previous progress, XP, and records are saved on this device.</p>}
    {onboarding}
    <div className="mascot-wrap"><motion.button type="button" className="mascot-button" aria-label="Show next Rugo expression" onClick={() => { play('select'); setExpressionIndex(index => (index + 1) % greetingExpressions.length) }} whileHover={{ scale: 1.05, rotate: -2 }} whileTap={{ scale: .93 }} transition={SPRING.snappy}><motion.span className="mascot-float" animate={mascotMood === 'celebrate' ? { y: [0, -8, 0] } : { y: 0 }} transition={mascotMood === 'celebrate' ? { duration: .7, repeat: Infinity, repeatDelay: .4 } : { duration: DUR.quick }}><Mascot mood={mascotMood}/></motion.span></motion.button><AnimatePresence mode="wait" initial={false}><motion.span key={expression.message} className="mascot-message" aria-live="polite" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: .18 }}>{expression.message}</motion.span></AnimatePresence></div>
    {chapters.map((chapter, chapterIndex) => {
      const first = chapterIndex * LEVELS_PER_CHAPTER
      const locked = first > completed
      const chapterComplete = completed >= first + chapter.drills.length && !unearnedLevels.some(index => index >= first && index < first + chapter.drills.length)
      const justUnlocked = justCleared !== null && completed === first
      return <motion.section className="chapter-section" key={chapter.title} aria-labelledby={`chapter-${chapterIndex}`} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .32, ease: EASE, delay: Math.min(chapterIndex * .04, .32) }}>
        <motion.div className={`unit ${locked ? 'next' : ''} ${justUnlocked ? 'unit-just-unlocked' : ''}`} whileHover={{ y: -2 }} transition={SPRING.soft}><div><span>CHAPTER {chapterIndex + 1} · DIFFICULTY {chapter.difficulty}/10</span><h2 id={`chapter-${chapterIndex}`}>{chapter.title}</h2></div><strong>{locked ? 'Locked' : chapterComplete ? 'Complete' : completed >= first + chapter.drills.length ? 'New levels' : `Level ${Math.min(completed - first + 1, chapter.drills.length)} of ${chapter.drills.length}`}</strong></motion.div>
        <div className="chapter-levels">{chapter.drills.map((drill, levelIndex) => {
          const index = first + levelIndex
          return <LevelNode key={`${chapterIndex}-${drill.name}`} index={index} completed={completed} stars={stars[index] || 0} offset={offsets[index]} unearned={unearnedLevels.includes(index)} justCleared={justCleared === index} delay={Math.min(levelIndex * .035, .25)} onHoverLevel={setHoveringLevel} start={start}/>
        })}</div>
      </motion.section>
    })}
  </div></main>
}
