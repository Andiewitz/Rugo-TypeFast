import { useBackGuard } from './useBackGuard'
import { ActionDialog } from '../components/ActionDialog'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Icon } from '../components/Icon'
import { TypingKeyboard } from '../components/lesson/TypingKeyboard'
import { EASE, SPRING } from '../motion/tokens'
import { SPRINT_SECONDS, readSprintBest, sprintFinished, sprintRemainingMs, sprintStats, sprintWindow, writeSprintBest, type SprintResult } from '../sprint.ts'
import type { KeyboardLayoutId } from '../keyboardLayouts.ts'
import './SprintPage.css'

export function SprintPage({ userId, onBack, keyboardLayout }: { userId: string; onBack: () => void; keyboardLayout?: KeyboardLayoutId }) {
  const [pending, setPending] = useState<'restart' | 'leave' | null>(null)
  const [textIndex, setTextIndex] = useState(0)
  const [record, setRecord] = useState(false)
  const [input, setInput] = useState('')
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [result, setResult] = useState<SprintResult | null>(null)
  const [best, setBest] = useState(() => readSprintBest(userId))
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const { text, start, visible } = sprintWindow(textIndex, input.length)

  const tick = useEffectEvent((current: number) => {
    if (result || startedAt === null) return
    setNow(current)
    if (!sprintFinished(startedAt, current)) return
    const final = sprintStats(text, input, SPRINT_SECONDS * 1000)
    setPending(null)
    setResult(final)
    setRecord(final.wpm > best)
    if (final.wpm > best) {
      writeSprintBest(final.wpm, userId)
      setBest(final.wpm)
    }
  })

  useEffect(() => {
    if (startedAt === null || result) return
    const timer = window.setInterval(() => tick(performance.now()), 100)
    return () => window.clearInterval(timer)
  }, [startedAt, result])

  function change(value: string) {
    const current = performance.now()
    if (result || sprintFinished(startedAt, current)) return
    if (startedAt === null && value.length > 0) {
      setStartedAt(current)
      setNow(current)
    }
    setInput(value)
  }

  const running = startedAt !== null && !result
  useBackGuard(running, () => setPending('leave'))
  function requestReset(action: 'restart' | 'leave') {
    if (running) setPending(action)
    else if (action === 'restart') restart()
    else onBack()
  }

  function restart() {
    const nextIndex = textIndex + 1
    setTextIndex(nextIndex)

    setInput('')
    setStartedAt(null)
    setNow(Date.now())
    setResult(null)
    window.setTimeout(() => inputRef.current?.focus(), 0)
  }

  const remaining = sprintRemainingMs(startedAt, now)
  const secondsLeft = Math.ceil(remaining / 1000)
  const live = sprintStats(text, input, startedAt === null ? 0 : now - startedAt < 1000 ? 0 : now - startedAt)
  const shown = result ?? live

  return <main className="activity sprint-page">
    <motion.section className="activity-card sprint-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
      <header className="sprint-head">
        <div>
          <span className="sprint-eyebrow">Practice · {SPRINT_SECONDS} seconds</span>
          <h1>Typing sprint</h1>
          <p>Type as much as you can before the timer runs out. This is practice only; it does not change your lesson progress.</p>
        </div>
        <div className="sprint-best" aria-label={`Personal best ${best} WPM`}>
          <span>Personal best</span>
          <strong>{best} WPM</strong>
        </div>
      </header>

      {result ? <motion.div className="sprint-result" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.soft }}>
        <span className="sprint-result-icon" aria-hidden="true"><Icon name="bolt" size={30}/></span>
        <h2>Sprint complete</h2>
        <p>{record ? 'A new personal best!' : 'Good rhythm. Try again to beat your best.'}</p>
        <div className="sprint-result-grid">
          <div><strong>{result.wpm}</strong><span>WPM</span></div>
          <div><strong>{result.accuracy}%</strong><span>Accuracy</span></div>
          <div><strong>{result.correctChars}</strong><span>Correct keys</span></div>
          <div><strong>{Math.round(result.seconds)}s</strong><span>Time</span></div>
        </div>
        <div className="sprint-actions">
          <button type="button" className="sprint-primary" onClick={restart}>Try another sprint</button>
          <button type="button" className="sprint-secondary" onClick={() => requestReset('leave')}>Back to practice</button>
        </div>
      </motion.div> : <>
        <div className="sprint-stats" aria-live="polite">
          <div><span>WPM</span><strong>{shown.wpm}</strong></div>
          <div><span>Accuracy</span><strong>{shown.accuracy}%</strong></div>
          <div className={secondsLeft <= 10 && startedAt !== null ? 'is-low' : ''}><span>Time left</span><strong>{secondsLeft}s</strong></div>
        </div>
        <div className="sprint-text" aria-label="Sprint passage">{[...visible].map((char, offset) => {
          const index = start + offset
          const typed = index < input.length
          const correct = typed && input[index] === char
          const className = typed ? (correct ? 'typed-correct' : 'typed-error') : index === input.length ? 'typing-cursor' : ''
          return <span key={index} className={className}>{char}</span>
        })}</div>
        <label className="sprint-label" htmlFor="sprint-input">Type the passage above</label>
        <textarea autoFocus ref={inputRef} id="sprint-input" className="sprint-input" value={input} onChange={event => change(event.target.value)} onPaste={event => event.preventDefault()} onDrop={event => event.preventDefault()} rows={3} spellCheck={false} autoCapitalize="off" autoComplete="off" placeholder="Start typing to start the timer…" disabled={Boolean(result)}/>
        <TypingKeyboard nextKey={text[input.length]} hasError={input.length > 0 && input.at(-1) !== text[input.length-1]} layout={keyboardLayout}/>
        <div className="sprint-actions">
          <button type="button" className="sprint-secondary" onClick={() => requestReset('restart')}>{running ? 'Restart with new passage' : 'New passage'}</button>
          <button type="button" className="sprint-secondary" onClick={() => requestReset('leave')}>Back to practice</button>
        </div>
      </>}
    </motion.section>
    {running && <ActionDialog open={pending !== null} warning title="End this sprint?"
      message="You’ll lose this attempt. The clock keeps running while you decide."
      cancelLabel="Keep typing" onCancel={() => {
        setPending(null)
        requestAnimationFrame(() => inputRef.current?.focus())
      }}>
      <button className="run-discard" onClick={() => {
        setPending(null)
        if (pending === 'restart') restart()
        else onBack()
      }}>{pending === 'restart' ? 'Start a new sprint' : 'End sprint'}</button>
    </ActionDialog>}
  </main>
}
