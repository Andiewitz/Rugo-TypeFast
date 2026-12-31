import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useSound } from '../sound/SoundProvider'
import { SoundToggle } from '../components/SoundToggle'
import { ActionDialog } from '../components/ActionDialog'
import { RugoJump } from '../components/RugoJump'
import { Coach } from '../components/coach/Coach'
import { TypingKeyboard } from '../components/lesson/TypingKeyboard'
import { SprintTrack } from '../components/SprintTrack'
import { legacySprintBest, sprintFinished, sprintRemainingMs, SPRINT_SECONDS } from '../sprint'
import { sprintHistory, saveSprint, sprintPassage } from '../sprintPassages'
import { scoreWords, sprintDrill, sprintSpeed } from '../sprintScoring'
import type { KeyboardLayoutId } from '../keyboardLayouts'
import { useBackGuard } from './useBackGuard'
import './SprintPage.css'

const duration = SPRINT_SECONDS * 1000
const seed = () => Math.floor(Math.random() * 4294967296)

export function SprintPage({ userId, onBack, keyboardLayout }: { userId: string; onBack: () => void; keyboardLayout: KeyboardLayoutId }) {
  const { play } = useSound()
  const reduced = useReducedMotion()
  const [run, setRun] = useState(seed)
  const [retry, setRetry] = useState(false)
  const [history, setHistory] = useState(() => sprintHistory(userId))
  const [legacy] = useState(() => legacySprintBest(userId))
  const [started, setStarted] = useState<number | null>(null)
  const [left, setLeft] = useState(duration)
  const [input, setInput] = useState('')
  const [erased, setErased] = useState(0)
  const [saved, setSaved] = useState(true)
  const [guide, setGuide] = useState(false)
  const [pending, setPending] = useState<'leave' | 'reset' | null>(null)
  const [drill, setDrill] = useState<string | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const targets = useMemo(() => sprintPassage(run).join(' ').split(' '), [run])
  const score = useMemo(() => scoreWords(targets, input), [targets, input])
  const speed = sprintSpeed(score.matches, duration - left)
  const done = left === 0
  const running = started !== null && !done
  const seconds = Math.ceil(left / 1000)
  const exercise = useMemo(() => done ? sprintDrill(score.words) : null, [done, score.words])
  const delta = (speed ?? 0) - (history.last ?? 0)
  const best = !retry && (speed ?? 0) > history.best
  const activeDrill = drill !== null && drill !== exercise?.text
  const nextKey = targets[score.cursor]?.[score.offset] ?? ' '

  useBackGuard(running || activeDrill, () => setPending('leave'))
  const tick = useEffectEvent(() => {
    const remaining = sprintRemainingMs(started, performance.now())
    if (!remaining && !done) {
      setPending(null)
      play('success')
      if (!retry) setSaved(saveSprint(sprintSpeed(score.matches, duration)!, userId))
    }
    setLeft(remaining)
  })
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(tick, 100)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [running])
  useLayoutEffect(() => {
    if (done && !activeDrill) title.current?.focus()
  }, [done, activeDrill])
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || pending || event.repeat || event.isComposing) return
      event.preventDefault()
      if (running || activeDrill) setPending('leave')
      else onBack()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [pending, onBack, running, activeDrill])

  function change(value: string) {
    const now = performance.now()
    if (sprintFinished(started, now) || value === input) return
    if (started === null && value) setStarted(now)
    if (value.length < input.length) setErased(n => n + input.length - value.length)
    play(value.length < input.length ? 'erase' : 'tap')
    setInput(value)
  }
  function restart(same = false) {
    if (!same) setRun(seed())
    setRetry(same)
    setStarted(null)
    setLeft(duration)
    setHistory(sprintHistory(userId))
    setSaved(true)
    setPending(null)
    setInput('')
    setDrill(null)
    setErased(0)
    requestAnimationFrame(() => field.current?.focus())
  }

  return <main className="sprint-frame">
    <header className="pace-bar">
      <button aria-label="Back to practice" onClick={() => running || activeDrill ? setPending('leave') : onBack()}>‹ Practice</button>
      <h1>60-second sprint</h1>
      {!done ? <button onClick={() => running ? setPending('reset') : restart()}>↻ {running ? 'Restart' : 'New text'}</button>
        : <button onClick={() => activeDrill ? setPending('leave') : onBack()}>Done</button>}
    </header>
    {!done ? <>
      <section className="pace-panel" key={run}>
        <div className="pace-stats">
          <div className={seconds <= 10 ? 'pace-low' : ''}><b>{seconds}</b> sec left</div>
          <div><b>{speed ?? '—'}</b> WPM</div>
          <div><b>{input ? score.match + '%' : '—'}</b> Match</div>
        </div>
        <div className="pace-rail"><div style={{ transform: 'scaleX(' + left / duration + ')' }}/></div>
        <SprintTrack targets={targets} score={score} input={input} field={field} change={change}/>
        <span role="status" className="screen-reader-only">{seconds <= 10 ? 'Ten seconds left' : running ? 'Sprint started' : ''}</span>
      </section>
      <div className="pace-tools">
        <SoundToggle compact/>
        <button aria-expanded={guide} onClick={() => { setGuide(!guide); field.current?.focus() }}>Keyboard guide · {guide ? 'On' : 'Off'}</button>
        <span>{retry ? 'Repeat · Unranked' : history.last !== null ? 'Device best · ' + history.best + ' WPM' : legacy ? 'Previous format · ' + legacy + ' WPM' : 'First sprint · Set your baseline'}</span>
      </div>
      <AnimatePresence>{guide && <motion.div className="pace-guide"
        initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
        transition={{ duration: reduced ? 0 : .22, ease: 'easeInOut' }}>
        <TypingKeyboard input={input} nextKey={nextKey} layout={keyboardLayout}/>
      </motion.div>}</AnimatePresence>
      {!running && <div className="pace-note"><Coach small mood="encourage"/><span>Five matching characters make one word. Fixes improve your final match.<br/>Free practice · No course XP or lesson minutes.</span></div>}
    </> : <section className="pace-panel pace-result">
      <RugoJump/>
      <h2 ref={title} tabIndex={-1}>{retry ? 'Repeat complete' : history.last === null ? 'Your sprint baseline' : best ? 'New sprint best!' : 'Sprint complete'}</h2>
      <strong>{speed} WPM</strong>
      <p>{retry ? 'Same passage · Your record stays separate.' : history.last === null ? 'Compare your next fresh run on this device.' :
        (delta === 0 ? 'Same speed as' : Math.abs(delta) + ' WPM ' + (delta > 0 ? 'faster' : 'slower') + ' than') + ' your last fresh sprint.'}</p>
      {!saved && <p role="alert">Device storage is unavailable. This result is temporary.</p>}
      <div className="pace-stats">
        <div><b>{score.match}%</b> Final match</div><div><b>{score.matches}</b> Matches</div><div><b>{erased}</b> Chars erased</div>
      </div>
      {exercise && drill === null && <button className="pace-drill" onClick={() => setDrill('')}>Practice “{exercise.pair}” · Two missed words, no timer</button>}
      {exercise && drill !== null && (activeDrill ? <label className="pace-drill">Type at your own pace · {exercise.text}
        <input autoFocus value={drill} onChange={e => {
          const text = e.target.value
          play(text === exercise.text ? 'save' : exercise.text.startsWith(text) ? 'tap' : 'mistake')
          setDrill(text)
        }} autoComplete="off" spellCheck={false}/>
        {!exercise.text.startsWith(drill) && 'Backspace to correct the word.'}
      </label> : <p role="status">Both words matched. Nice recovery!</p>)}
      {!exercise && <p>{score.edits ? 'Try the same text slowly. Check the last letter before each space.' : 'Try a fresh passage and keep your rhythm steady.'}</p>}
      <div className="pace-actions">{activeDrill ? <button onClick={() => setDrill(null)}>Stop drill</button> : <>
        <button className="pace-primary" onClick={() => restart()}>New sprint</button>
        <button onClick={() => restart(true)}>Retry same text</button>
      </>}</div>
    </section>}
    <ActionDialog open={!!pending} warning title={activeDrill ? 'Leave the drill?' : 'End this sprint?'}
      message={activeDrill ? 'Your sprint is complete. This drill will end.' : 'You’ll lose this attempt. The clock keeps running while you decide.'}
      context={running ? seconds + ' seconds left' : undefined} cancelLabel="Keep typing"
      onCancel={() => { setPending(null); requestAnimationFrame(() => field.current?.focus()) }}>
      <button className="run-discard" onClick={() => pending === 'reset' ? restart() : onBack()}>{pending === 'reset' ? 'Start a new sprint' : activeDrill ? 'Leave drill' : 'End sprint'}</button>
    </ActionDialog>
  </main>
}
