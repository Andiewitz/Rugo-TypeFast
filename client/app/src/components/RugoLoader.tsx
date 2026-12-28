import { motion, useIsPresent, useReducedMotion } from 'motion/react'
import { Meadow } from './Meadow'
import { RugoJump } from './RugoJump'
import './RugoLoader.css'

export function RugoLoader({ label, round = false }: { label: string; round?: boolean }) {
  return <div className="rugo-loader" role="status">
    <RugoJump/>
    <div className="loader-keys" aria-hidden="true">
      {Array.from('RUGO', letter => <kbd key={letter}>{letter}</kbd>)}
    </div>
    <span>{label}</span>
    <div className="loader-track" role="progressbar" aria-label={label} data-timed={round || undefined}>
      <div className="loader-runner"/>
    </div>
  </div>
}

export function LessonSky({ label, cancel }: { label: string; cancel?: () => void }) {
  const present = useIsPresent()
  const reduced = useReducedMotion()
  return <motion.main className="lesson-wait" inert={!present}
    exit={{ opacity: 0, scale: 1.06 }} transition={{ duration: reduced ? 0 : .28, ease: 'easeInOut' }}>
    <Meadow/>
    <RugoLoader label={label}/>
    {cancel && <button className="primary-button" onClick={cancel}>Cancel</button>}
  </motion.main>
}
