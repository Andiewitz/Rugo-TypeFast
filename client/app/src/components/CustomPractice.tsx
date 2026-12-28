import { useEffect, useRef, useState, type FormEvent } from 'react'
import { motion } from 'motion/react'
import { useBackGuard } from '../pages/useBackGuard'
import { useSound } from '../sound/SoundProvider'
import { SoundToggle } from './SoundToggle'
import { ActionDialog } from './ActionDialog'
import { Icon } from './Icon'
import { TypingKeyboard } from './lesson/TypingKeyboard'
import { EASE, SPRING } from '../motion/tokens'
import { CUSTOM_SAMPLE_TEXT, CUSTOM_TEXT_MAX, customPracticeStats, validateCustomText, type CustomPracticeResult } from '../customPractice.ts'
import type { KeyboardLayoutId } from '../keyboardLayouts.ts'
import './CustomPractice.css'

type Mode = 'setup' | 'practice' | 'done'

export function CustomPractice({ keyboardLayout, onBack }: { keyboardLayout?: KeyboardLayoutId; onBack: () => void }) {
  const { play } = useSound()
  const [confirm, setConfirm] = useState<'exit' | 'edit' | 'sample' | null>(null)
  const target = useRef<HTMLDivElement>(null)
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

  const dirty = mode !== 'done' && draft.length > 0
  useBackGuard(dirty, () => setConfirm('exit'))

  useEffect(() => {
    const box = target.current
    const cursor = box?.querySelector<HTMLElement>('.typing-cursor')
    if (!box || !cursor) return
    const distance = cursor.getBoundingClientRect().top - box.getBoundingClientRect().top
    if (distance < 8 || distance + cursor.offsetHeight > box.clientHeight - 8) {
      box.scrollTop += distance - box.clientHeight / 2
    }
  }, [input, mode])

  function edit() {
    setMode('setup')
    setInput('')
    setStartedAt(null)
    setResult(null)
  }
  function sample() {
    setDraft(CUSTOM_SAMPLE_TEXT)
    setError(null)
  }
  function exit() {
    if (dirty) setConfirm('exit')
    else onBack()
  }
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.repeat || confirm) return
      event.preventDefault()
      if (dirty) setConfirm('exit')
      else onBack()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [dirty, confirm, onBack])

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
    if (input !== next) {
      play(next === text ? 'success' : next.length < input.length ? 'erase' :
        next.at(-1) === text[next.length - 1] ? 'tap' : 'mistake')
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
        <SoundToggle compact/>
        <button type="button" className="custom-practice-back" onClick={exit}>Back to practice</button>
      </header>

      {mode === 'setup' && <form className="custom-practice-form" onSubmit={start}>
        <label htmlFor="custom-practice-text">Your practice text</label>
        <p>20–600 characters · Spaces and line breaks count. Your text stays on this page.</p>
        <textarea id="custom-practice-text" value={draft} onChange={event => { setDraft(event.target.value); setError(event.target.value.length > CUSTOM_TEXT_MAX ? 'Shorten this passage to 600 characters.' : null) }} rows={5} aria-invalid={draft.length > CUSTOM_TEXT_MAX} autoFocus placeholder="Paste or type the text you want to practice…" spellCheck={false}/>
        <div className="custom-practice-meta">
          <span>{draft.length} / {CUSTOM_TEXT_MAX} characters</span>
          <button type="button" className="custom-practice-sample" onClick={() => draft ? setConfirm('sample') : sample()}>Use a sample</button>
        </div>
        {error && <p className="custom-practice-error" role="alert">{error}</p>}
        <div className="custom-practice-actions">
          <button type="submit" className="custom-practice-primary">Start custom practice</button>
        </div>
      </form>}

      {mode === 'practice' && <>
        <div className="custom-practice-stats">
          <div><span>WPM</span><strong>{live.wpm}</strong></div>
          <div><span>Final match</span><strong>{live.accuracy}%</strong></div>
          <div><span>Progress</span><strong>{input.length} / {text.length}</strong></div>
        </div>
        <div ref={target} className="custom-practice-text" aria-label="Custom practice text">{[...text].map((char, index) => {
          const typed = index < input.length
          const correct = typed && input[index] === char
          const className = typed ? (correct ? 'typed-correct' : 'typed-error') : index === input.length ? 'typing-cursor' : ''
          return <span key={index} className={className}>{char === '\n' ? '↵\n' : char === '\t' ? '⇥' : char === ' ' && index === input.length ? '·' : char}</span>
        })}</div>
        <label className="custom-practice-label" htmlFor="custom-practice-input">Match the text above, including spaces. Fix errors or submit at the end.</label>
        <textarea autoFocus ref={inputRef} id="custom-practice-input" maxLength={text.length}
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
        <TypingKeyboard input={input} nextKey={text[input.length]} hasError={[...input].some((char, index) => char !== text[index])} layout={keyboardLayout}/>
        <div className="custom-practice-actions">
          <button type="button" className="custom-practice-secondary" onClick={() => input && mode === 'practice' ? setConfirm('edit') : edit()}>Edit text</button>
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
          <div><strong>{result.accuracy}%</strong><span>Final match</span></div>
          <div><strong>{result.correctChars}</strong><span>Correct keys</span></div>
          <div><strong>{Math.round(result.seconds)}s</strong><span>Time</span></div>
        </div>
        <div className="custom-practice-actions">
          <button type="button" className="custom-practice-primary" onClick={practiceAgain}>Practice again</button>
          <button type="button" className="custom-practice-secondary" onClick={edit}>Edit text</button>
          <button type="button" className="custom-practice-secondary" onClick={exit}>Back to practice</button>
        </div>
      </motion.div>}
    </motion.section>
    <ActionDialog open={!!confirm} warning
      title={confirm === 'sample' ? 'Replace this text?' : confirm === 'edit' ? 'Restart with edits?' : 'Leave custom practice?'}
      message={confirm === 'edit' ? 'Your passage stays here. Your current attempt will be cleared.' : 'Your draft and any typing in this attempt will be lost.'}
      cancelLabel={mode === 'setup' ? 'Keep editing' : 'Keep typing'}
      onCancel={() => { setConfirm(null); requestAnimationFrame(() => inputRef.current?.focus()) }}>
      {confirm === 'exit' && mode === 'practice' && <button onClick={() => { setConfirm(null); edit() }}>Edit text</button>}
      <button className="run-discard" onClick={() => {
        setConfirm(null)
        if (confirm === 'sample') sample()
        else if (confirm === 'edit') edit()
        else onBack()
      }}>{confirm === 'sample' ? 'Replace text' : confirm === 'edit' ? 'Edit passage' : 'Discard and leave'}</button>
    </ActionDialog>
  </main>
}
