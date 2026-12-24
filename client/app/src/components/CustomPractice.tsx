import { useEffect, useRef, useState, type FormEvent } from 'react'
import { motion } from 'motion/react'
import { Icon } from './Icon'
import { TypingKeyboard } from './lesson/TypingKeyboard'
import { EASE, SPRING } from '../motion/tokens'
import { CUSTOM_SAMPLE_TEXT, CUSTOM_TEXT_MAX, customPracticeStats, validateCustomText, type CustomPracticeResult } from '../customPractice.ts'
import type { KeyboardLayoutId } from '../keyboardLayouts.ts'
import './CustomPractice.css'

type Mode = 'setup' | 'practice' | 'done'

export function CustomPractice({ keyboardLayout, onBack }: { keyboardLayout?: KeyboardLayoutId; onBack: () => void }) {
  const [mode, setMode] = useState<Mode>('setup')
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [input, setInput] = useState('')
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [result, setResult] = useState<CustomPracticeResult | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (mode !== 'practice' || startedAt === null) return
    const timer = window.setInterval(() => setNow(performance.now()), 100)
    return () => window.clearInterval(timer)
  }, [mode, startedAt])

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const check = validateCustomText(draft)
    if (!check.ok) {
      setError(check.error)
      return
    }
    setError(null)
    setText(check.text)
    setInput('')
    setStartedAt(null)
    setNow(Date.now())
    setResult(null)
    setMode('practice')
    window.setTimeout(() => inputRef.current?.focus(), 0)
  }

  function change(value: string) {
    if (mode !== 'practice') return
    const next = value.slice(0, text.length)
    let start = startedAt
    if (start === null && next.length > 0) {
      start = performance.now()
      setStartedAt(start)
      setNow(start)
    }
    setInput(next)
    if (next === text) {
      const elapsed = start === null ? 0 : performance.now() - start
      setResult(customPracticeStats(text, next, elapsed))
      setMode('done')
    }
  }

  function practiceAgain() {
    setInput('')
    setStartedAt(null)
    setNow(Date.now())
    setResult(null)
    setMode('practice')
    window.setTimeout(() => inputRef.current?.focus(), 0)
  }

  const elapsed = startedAt === null ? 0 : Math.max(0, now - startedAt)
  const live = customPracticeStats(text, input, elapsed)

  return <main className="activity custom-practice-page">
    <motion.section className="activity-card custom-practice-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
      <header className="custom-practice-head">
        <div>
          <span className="custom-practice-eyebrow">Practice · Your text</span>
          <h1>Custom text practice</h1>
          <p>Type your own sentence, paragraph, or code snippet. This is practice only; it does not change your lesson progress.</p>
        </div>
        <button type="button" className="custom-practice-back" onClick={onBack}>Back to practice</button>
      </header>

      {mode === 'setup' && <form className="custom-practice-form" onSubmit={start}>
        <label htmlFor="custom-practice-text">Your practice text</label>
        <textarea id="custom-practice-text" value={draft} onChange={event => { setDraft(event.target.value); setError(null) }} rows={5} maxLength={CUSTOM_TEXT_MAX + 50} placeholder="Paste or type the text you want to practice…" spellCheck={false}/>
        <div className="custom-practice-meta">
          <span>{draft.length} / {CUSTOM_TEXT_MAX} characters</span>
          <button type="button" className="custom-practice-sample" onClick={() => { setDraft(CUSTOM_SAMPLE_TEXT); setError(null) }}>Use a sample</button>
        </div>
        {error && <p className="custom-practice-error" role="alert">{error}</p>}
        <div className="custom-practice-actions">
          <button type="submit" className="custom-practice-primary">Start custom practice</button>
        </div>
      </form>}

      {mode === 'practice' && <>
        <div className="custom-practice-stats" aria-live="polite">
          <div><span>WPM</span><strong>{live.wpm}</strong></div>
          <div><span>Accuracy</span><strong>{live.accuracy}%</strong></div>
          <div><span>Progress</span><strong>{input.length} / {text.length}</strong></div>
        </div>
        <div className="custom-practice-text" aria-label="Custom practice text">{[...text].map((char, index) => {
          const typed = index < input.length
          const correct = typed && input[index] === char
          const className = typed ? (correct ? 'typed-correct' : 'typed-error') : index === input.length ? 'typing-cursor' : ''
          return <span key={index} className={className}>{char === '\n' ? '↵\n' : char === '\t' ? '⇥' : char}</span>
        })}</div>
        <label className="custom-practice-label" htmlFor="custom-practice-input">Type the text above. Fix any errors or submit your attempt when you reach the end.</label>
        <textarea ref={inputRef} id="custom-practice-input" maxLength={text.length}
          onKeyDown={event => {
            if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return
            const { selectionStart, selectionEnd } = event.currentTarget
            if (text[selectionStart] !== '\t' || selectionStart !== selectionEnd || input.length >= text.length) return
            event.preventDefault()
            change(input.slice(0, selectionStart) + '\t' + input.slice(selectionStart))
            requestAnimationFrame(() => inputRef.current?.setSelectionRange(selectionStart+1, selectionStart+1))
          }} className="custom-practice-input" value={input} onChange={event => change(event.target.value)} onPaste={event => event.preventDefault()} onDrop={event => event.preventDefault()} rows={4} spellCheck={false} autoCapitalize="off" autoComplete="off" placeholder="Start typing to start the timer…"/>
        {input.length === text.length && <div className="custom-practice-actions">
          <p role="status">You can still correct the highlighted keys.</p>
          <button type="button" className="custom-practice-primary" onClick={() => {
            setResult(customPracticeStats(text, input, startedAt === null ? 0 : performance.now() - startedAt))
            setMode('done')
          }}>Submit attempt</button>
        </div>}
        <TypingKeyboard nextKey={text[input.length]} hasError={[...input].some((char, index) => char !== text[index])} layout={keyboardLayout}/>
        <div className="custom-practice-actions">
          <button type="button" className="custom-practice-secondary" onClick={() => { setMode('setup'); setInput(''); setStartedAt(null); setResult(null) }}>Edit text</button>
        </div>
      </>}

      {mode === 'done' && result && <motion.div className="custom-practice-result" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.soft }}>
        <span className="custom-practice-result-icon" aria-hidden="true"><Icon name="check" size={28}/></span>
        <h2>Custom practice complete</h2>
        <p>{result.accuracy === 100 ? 'Every character matches. Try again to improve your rhythm.' :
          result.accuracy < 60 ? 'Try a shorter passage. Focus on one word at a time before building speed.' :
          'Try the same text again slowly. Check the highlighted characters before submitting.'}</p>
        <div className="custom-practice-result-grid">
          <div><strong>{result.wpm}</strong><span>WPM</span></div>
          <div><strong>{result.accuracy}%</strong><span>Accuracy</span></div>
          <div><strong>{result.correctChars}</strong><span>Correct keys</span></div>
          <div><strong>{Math.round(result.seconds)}s</strong><span>Time</span></div>
        </div>
        <div className="custom-practice-actions">
          <button type="button" className="custom-practice-primary" onClick={practiceAgain}>Practice again</button>
          <button type="button" className="custom-practice-secondary" onClick={() => { setMode('setup'); setInput(''); setStartedAt(null); setResult(null) }}>Edit text</button>
          <button type="button" className="custom-practice-secondary" onClick={onBack}>Back to practice</button>
        </div>
      </motion.div>}
    </motion.section>
  </main>
}
