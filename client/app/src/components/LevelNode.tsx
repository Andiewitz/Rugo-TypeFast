import { useRef, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Icon } from './Icon'
import { lessons } from '../curriculum'
import { SPRING } from '../motion/tokens'

const spring = SPRING.snappy

export function LevelNode({ index, completed, stars, offset, unearned, justCleared, delay, onHoverLevel, start }: { index: number; completed: number; stars: number; unearned: boolean; justCleared: boolean; offset: number; delay: number; onHoverLevel: (hovering: boolean) => void; start: (index: number) => void }) {
  const lesson = lessons[index]
  const done = index < completed && !unearned
  const available = index <= completed
  const current = index === completed
  const label = `${done ? 'Replay' : available ? 'Start' : 'Locked'} level ${lesson.levelIndex + 1}: ${lesson.name}`
  const [nudging, setNudging] = useState(false)
  const stackRef = useRef<HTMLDivElement>(null)

  function nudge() {
    if (available) return
    setNudging(false)
    requestAnimationFrame(() => setNudging(true))
  }

  const node = <>
    <AnimatePresence>
      {justCleared && <motion.span className="level-burst" aria-hidden="true" initial={{ scale: .6, opacity: .9 }} animate={{ scale: 2, opacity: 0 }} exit={{ opacity: 0 }} transition={{ duration: .7, ease: 'easeOut' }} />}
    </AnimatePresence>
    {current && <span className="level-halo" aria-hidden="true" />}
    <motion.button type="button" className={`level-circle ${done ? 'complete' : current ? 'current' : available ? 'available' : 'locked'}`} disabled={!available} onClick={() => start(index)} aria-label={label} whileHover={available ? { scale: 1.08, rotate: -2 } : {}} whileTap={available ? { scale: .93 } : {}} transition={spring}>
      <Icon name={done ? 'check' : available ? 'keyboard' : 'lock'} size={current ? 40 : 30} className={done ? 'level-check' : undefined}/>
    </motion.button>
    <span>Level {lesson.levelIndex + 1} · {lesson.name}</span>
    {stars > 0 && <div className="path-stars" aria-label={`Best: ${stars} out of 3 stars`}>{[0, 1, 2].map(star => <motion.span key={star} className={star < stars ? 'earned' : 'empty'} initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...SPRING.bouncy, delay: .08 + star * .06 }}>{star < stars ? '★' : '☆'}</motion.span>)}</div>}
  </>
  const position = { '--node-offset': `${offset}px` } as CSSProperties
  const stack = <div ref={stackRef} className={`level-node-stack ${nudging ? 'is-nudging' : ''}`} onPointerDown={nudge} onAnimationEnd={(event) => { if (event.target === event.currentTarget) setNudging(false) }} onMouseEnter={() => onHoverLevel(true)} onMouseLeave={() => onHoverLevel(false)}>{node}</div>

  if (current) return <motion.div className="current-level" style={position} initial={{ opacity: 0, y: 14, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ ...SPRING.soft, delay }}>
    <div className="current-content"><span className="start-bob"><motion.button type="button" className="start-label" onClick={() => start(index)} whileHover={{ scale: 1.06 }} whileTap={{ scale: .95 }} transition={spring}>START</motion.button></span>{stack}</div>
  </motion.div>
  return <motion.div className="level" style={position} initial={{ opacity: 0, y: 10, scale: .94 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ ...SPRING.soft, delay }}>{stack}</motion.div>
}
