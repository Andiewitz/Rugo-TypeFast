import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Mascot } from './Mascot'
import { Skeleton } from './Skeleton'
import { DUR, EASE } from '../motion/tokens'
import './LessonLoading.css'

const duration = 2400
const messages = [
  'Preparing your lesson…',
  'Warming up those typing fingers…',
  'Almost ready. Let’s do this!',
]

export function LessonLoading({ index, onReady }: { index: number; onReady: (index: number) => void }) {
  const [progress, setProgress] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const messageIndex = Math.min(messages.length - 1, Math.floor(progress / 34))

  useEffect(() => {
    const startedAt = Date.now()
    const interval = window.setInterval(() => {
      setProgress(Math.min(100, Math.round((Date.now() - startedAt) / duration * 100)))
    }, 80)
    const timeout = window.setTimeout(() => setLeaving(true), duration)
    return () => { window.clearInterval(interval); window.clearTimeout(timeout) }
  }, [index])

  useEffect(() => {
    if (!leaving) return
    const timeout = window.setTimeout(() => onReady(index), 220)
    return () => window.clearTimeout(timeout)
  }, [leaving, index, onReady])

  return <motion.main className="lesson-loading" animate={leaving ? { opacity: 0, y: -12 } : { opacity: 1, y: 0 }} transition={{ duration: .22, ease: EASE }}>
    <section className="lesson-loading-card" aria-labelledby="loading-title">
      <div className="lesson-loading-art" aria-hidden="true">
        <div className="walk-lane"><div className="walking-rugo"><Mascot motion="walk" mood="curious"/></div></div>
        <div className="walking-ground"/>
      </div>
      <h1 id="loading-title">Rugo is getting things ready</h1>
      <div className="lesson-loading-message" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          <motion.p key={messageIndex} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: DUR.quick, ease: EASE }}>{messages[messageIndex]}</motion.p>
        </AnimatePresence>
      </div>
      <div className="lesson-loading-track" role="progressbar" aria-label="Preparing lesson" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
        <div className="lesson-loading-fill" style={{ transform: `scaleX(${progress / 100})` }} />
      </div>
      <div className="lesson-loading-skeleton" aria-hidden="true">
        <Skeleton width="58%" height={14} />
        <Skeleton width="86%" height={14} />
        <Skeleton width="72%" height={14} />
        <span className="lesson-loading-skeleton-stats"><Skeleton width="100%" height={44} /><Skeleton width="100%" height={44} /><Skeleton width="100%" height={44} /></span>
      </div>
      <span className="lesson-loading-caption">Getting your next lesson ready</span>
    </section>
  </motion.main>
}
