import type { CSSProperties } from 'react'
import { motion } from 'motion/react'
import { Icon } from './Icon'
import { lessons } from '../curriculum'

const spring = { type: 'spring', stiffness: 320, damping: 20 } as const

export function LevelNode({ index, completed, stars, offset, unearned, start }: { index: number; completed: number; stars: number; unearned: boolean; offset: number; start: (index: number) => void }) {
  const lesson = lessons[index]
  const done = index < completed && !unearned
  const available = index <= completed
  const current = index === completed
  const label = `${done ? 'Replay' : available ? 'Start' : 'Locked'} level ${lesson.levelIndex + 1}: ${lesson.name}`
  const node = <><motion.button type="button" className={`level-circle ${done ? 'complete' : current ? 'current' : available ? 'available' : 'locked'}`} disabled={!available} onClick={() => start(index)} aria-label={label} whileHover={available ? { scale: 1.08, rotate: -2 } : {}} whileTap={available ? { scale: .93 } : {}} transition={spring}><Icon name={done ? 'check' : available ? 'keyboard' : 'lock'} size={current ? 40 : 30}/></motion.button><span>Level {lesson.levelIndex + 1} · {lesson.name}</span>{stars > 0 && <motion.span className="path-stars" aria-label={`Best: ${stars} out of 3 stars`} initial={{ opacity: 0, scale: .7 }} animate={{ opacity: 1, scale: 1 }} transition={{ ...spring, delay: .1 }}>{'★'.repeat(stars)}{'☆'.repeat(3 - stars)}</motion.span>}</>
  const position = { '--node-offset': `${offset}px` } as CSSProperties
  if (current) return <div className="current-level" style={position}><div className="current-content"><motion.button type="button" className="start-label" onClick={() => start(index)} whileHover={{ scale: 1.06 }} whileTap={{ scale: .95 }} transition={spring}>START</motion.button>{node}</div></div>
  return <div className="level" style={position}>{node}</div>
}
