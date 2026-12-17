import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Icon } from '../components/Icon'
import { TypingKeyboard } from '../components/lesson/TypingKeyboard'
import { EASE, SPRING } from '../motion/tokens'
import { SPRINT_SECONDS, readSprintBest, sprintFinished, sprintRemainingMs, sprintStats, sprintText, writeSprintBest, type SprintResult } from '../sprint.ts'
import type { KeyboardLayoutId } from '../keyboardLayouts.ts'
import './SprintPage.css'

export function SprintPage({ userId, onBack, keyboardLayout }: { userId: string; onBack: () => void; keyboardLayout?: KeyboardLayoutId }) {
  const [textIndex, setTextIndex] = useState(0)
  const [text, setText] = useState(() => sprintText(0))
  const [input, setInput] = useState('')
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [result, setResult] = useState<SprintResult | null>(null)
  const [best, setBest] = useState(() => readSprintBest(userId))
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (startedAt === null || result) return
    const timer = window.setInterval(() => {
      const current = performance.now()
      setNow(current)
      if (!sprintFinished(startedAt, current)) return
      const final = sprintStats(text, input, SPRINT_SECONDS * 1000)
      setResult(final)
      if (final.wpm > best) {
        writeSprintBest(final.wpm, userId)
        setBest(final.wpm)
      }
    }, 100)
    return () => window.clearInterval(timer)
  }, [startedAt, result, text, input, best, userId])

  function change(value: string) {
    if (result) return
    let start = startedAt
    if (start === null && value.length > 0) {
      start = performance.now()
      setStartedAt(start)
      setNow(start)
    }
    const next = value.slice(0, text.length)
    setInput(next)
    if (next.length >= text.length) {
      const elapsed = start === null ? 0 : Math.min(performance.now() - start, SPRINT_SECONDS * 1000)
      const final = sprintStats(text, next, elapsed)
      setResult(final)
      if (final.wpm > best) {
        writeSprintBest(final.wpm, userId)
        setBest(final.wpm)
      }
    }
  }

  function restart() {
    const nextIndex = textIndex + 1
    setTextIndex(nextIndex)
    setText(sprintText(nextIndex))
    setInput('')
    setStartedAt(null)
    setNow(Date.now())
    setResult(null)
    window.setTimeout(() => inputRef.current?.focus(), 0)
  }

  const remaining = sprintRemainingMs(startedAt, now)
  const secondsLeft = Math.ceil(remaining / 1000)
  const live = sprintStats(text, input, startedAt === null ? 0 : Math.max(1, now - startedAt))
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
        <p>{result.wpm >= best && result.wpm > 0 ? 'A new personal best!' : 'Good rhythm. Try again to beat your best.'}</p>
        <div className="sprint-result-grid">
          <div><strong>{result.wpm}</strong><span>WPM</span></div>
          <div><strong>{result.accuracy}%</strong><span>Accuracy</span></div>
          <div><strong>{result.correctChars}</strong><span>Correct keys</span></div>
          <div><strong>{Math.round(result.seconds)}s</strong><span>Time</span></div>
        </div>
        <div className="sprint-actions">
          <button type="button" className="sprint-primary" onClick={restart}>Try another sprint</button>
          <button type="button" className="sprint-secondary" onClick={onBack}>Back to practice</button>
        </div>
      </motion.div> : <>
        <div className="sprint-stats" aria-live="polite">
          <div><span>WPM</span><strong>{shown.wpm}</strong></div>
          <div><span>Accuracy</span><strong>{shown.accuracy}%</strong></div>
          <div className={secondsLeft <= 10 && startedAt !== null ? 'is-low' : ''}><span>Time left</span><strong>{secondsLeft}s</strong></div>
        </div>
        <div className="sprint-text" aria-label="Sprint passage">{[...text].map((char, index) => {
          const typed = index < input.length
          const correct = typed && input[index] === char
          const className = typed ? (correct ? 'typed-correct' : 'typed-error') : index === input.length ? 'typing-cursor' : ''
          return <span key={index} className={className}>{char}</span>
        })}</div>
        <label className="sprint-label" htmlFor="sprint-input">Type the passage above</label>
        <textarea ref={inputRef} id="sprint-input" className="sprint-input" value={input} onChange={event => change(event.target.value)} onPaste={event => event.preventDefault()} onDrop={event => event.preventDefault()} rows={3} spellCheck={false} autoCapitalize="off" autoComplete="off" placeholder="Start typing to start the timer…" disabled={Boolean(result)}/>
        <TypingKeyboard nextKey={text[input.length]} hasError={[...input].some((char, index) => char !== text[index])} layout={keyboardLayout}/>
        <div className="sprint-actions">
          <button type="button" className="sprint-secondary" onClick={restart}>New passage</button>
          <button type="button" className="sprint-secondary" onClick={onBack}>Back to practice</button>
        </div>
      </>}
    </motion.section>
  </main>
}
