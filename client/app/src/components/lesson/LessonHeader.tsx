import { AnimatePresence, motion } from 'motion/react'
import { Mascot } from '../Mascot'
import { SoundToggle } from '../SoundToggle'
import { AnimatedNumber } from '../../motion/AnimatedNumber'
import { SPRING } from '../../motion/tokens'
import { ComboFeedback } from './ComboFeedback'
import type { ComboMilestone } from './ComboFeedback'

function formatTime(ms: number) { const seconds = Math.floor(ms / 1000); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` }

export function LessonHeader({ paused, pause, progress, combo, wpm, accuracy, hasTyped, hasError, mistakeCount, maxMistakes, elapsedMs, bestWpm, milestone, onDismissMilestone, onClose }: { pause: () => void; paused: boolean; progress: number; combo: number; wpm: number; accuracy: number; hasTyped: boolean; hasError: boolean; mistakeCount: number; maxMistakes: number; elapsedMs: number; bestWpm: number; milestone: ComboMilestone | null; onDismissMilestone: () => void; onClose: () => void }) {
  const remaining = maxMistakes - mistakeCount
  const personalBest = bestWpm > 0 && wpm > bestWpm
  const message = remaining === 0 ? (hasError ? 'Backspace to fix it. Take care: no mistakes left.' : 'No mistakes left. Take your time!') : remaining === 1 ? (hasError ? 'Backspace to fix it. One mistake left.' : 'One mistake left. You can do this!') : hasError ? 'No worries! Backspace to fix it.' : combo >= 20 ? 'Incredible rhythm! Keep it going!' : combo >= 10 ? `${combo} clean keys in a row. Keep it up!` : combo > 2 ? 'Nice rhythm! Keep your eyes on the screen.' : 'Find your home row and take your time.'
  return <>
    <div className="lesson-topbar"><button type="button" className="lesson-close" onClick={onClose} aria-label="Close lesson">×</button><div className={`lesson-progress ${progress >= 100 ? 'is-complete' : ''}`} role="progressbar" aria-label="Lesson progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><span style={{width: `${progress}%`}} /><i className="progress-tick" style={{ left: '25%' }} /><i className="progress-tick" style={{ left: '50%' }} /><i className="progress-tick" style={{ left: '75%' }} /><i className="progress-sweep" /></div><SoundToggle compact/>
      <button type="button" className="lesson-pause-button" onClick={pause}>{paused ? 'Resume' : 'Pause'}</button>
      <div className={`lesson-combo ${combo >= 20 ? 'combo-hot' : combo >= 10 ? 'combo-warm' : ''}`}><span aria-hidden="true" className="combo-flame">🔥</span> <motion.span key={combo} className="combo-value" initial={{ scale: 1.2 }} animate={{ scale: 1 }} transition={SPRING.bouncy}>{combo}</motion.span> combo</div></div>
    <div className="lesson-dashboard"><div className="lesson-coach"><Mascot mood={hasError ? 'encourage' : combo >= 20 ? 'celebrate' : combo >= 10 ? 'happy' : 'idle'}/><p><ComboFeedback milestone={remaining > 1 ? milestone : null} onDismiss={onDismissMilestone}/>{(!milestone || remaining <= 1) && message}</p></div><div className="lesson-stats"><div className="lesson-stat"><span>WPM</span><strong><AnimatedNumber value={wpm} duration={0.35}/></strong><small>Best: {bestWpm}</small></div><div className="lesson-stat"><span>Accuracy</span><strong>{hasTyped ? <><AnimatedNumber value={accuracy} duration={0.3}/>%</> : '—'}</strong><small>{hasTyped ? (accuracy >= 95 ? 'On target' : 'Keep going') : 'Start typing'}</small></div><div className="lesson-stat"><span>Time</span><strong>{formatTime(elapsedMs)}</strong><small>Elapsed</small></div></div></div>
    <AnimatePresence>{personalBest && <motion.p className="lesson-pb" initial={{ opacity: 0, y: 6, scale: .9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }} transition={SPRING.bouncy}>New personal best!</motion.p>}</AnimatePresence>
  </>
}
