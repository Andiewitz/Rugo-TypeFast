import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useBackGuard } from '../pages/useBackGuard'
import { lessons } from '../progress'
import { LessonResult } from './lesson/LessonResult'
import { LessonHeader } from './lesson/LessonHeader'
import { HomeRowIntro } from './lesson/HomeRowIntro'
import { ChapterIntro } from './lesson/ChapterIntro'
import { alignCaret } from './lesson/edits'
import { RugoLoader } from './RugoLoader'
import { Meadow } from './Meadow'
import { beatLength } from '../motion/openingBeat'
import { useSound } from '../sound/SoundProvider'
import { RoundReady } from './lesson/RoundReady'
import { describeKey } from './lesson/mistakes'
import { LessonText } from './lesson/LessonText'
import { TypingKeyboard } from './lesson/TypingKeyboard'
import { useTypingLesson, type LessonResultData } from './lesson/useTypingLesson'
import { createRounds, ROUNDS_PER_LEVEL } from './lesson/rounds'
import type { ServerLesson } from '../progressSync'
import { lessons as bundledLessons } from '../curriculum'
import { aggregateRounds, recordRetry } from './lesson/aggregateRounds'
import { DUR, EASE } from '../motion/tokens'
import type { DailyLoopSummary } from '../dailyLoop.ts'
import type { KeyboardLayoutId } from '../keyboardLayouts.ts'
import { checkpointStore, type Checkpoint } from './lesson/checkpoint'
import { BreakMenu } from './lesson/BreakMenu'
import './lesson/Lesson.css'

type LessonProps = { onReplay: () => void; userId: string; edition: string; index: number; bestWpm: number; isFirstClear: boolean; showIntro?: boolean; serverLesson?: ServerLesson | null; onNext?: () => void; onClose: () => void; onFinish: (index: number, seconds: number, wpm: number, accuracy: number) => void; daily?: DailyLoopSummary | null; onOpenQuests?: () => void; onOpenLeagues?: () => void; keyboardLayout?: KeyboardLayoutId }

type LessonMeta = { minWpm: number; maxMistakes: number; caseSensitive: boolean; name: string; chapterIndex: number; levelIndex: number }

function lessonMeta(index: number, serverLesson?: ServerLesson | null): LessonMeta {
  if (serverLesson && serverLesson.chapter_index === Math.floor(index / 5) && serverLesson.level_index === index % 5) {
    return { minWpm: serverLesson.min_wpm, maxMistakes: serverLesson.max_mistakes, caseSensitive: serverLesson.case_sensitive, name: serverLesson.name, chapterIndex: serverLesson.chapter_index, levelIndex: serverLesson.level_index }
  }
  const bundled = bundledLessons[index]
  return { minWpm: bundled.minWpm, maxMistakes: bundled.maxMistakes, caseSensitive: bundled.caseSensitive, name: bundled.name, chapterIndex: bundled.chapterIndex, levelIndex: bundled.levelIndex }
}

function RoundAttempt({ launch, index, text, round, bestWpm, entrance, meta, rehearse, warmup, leave, discard, onClose, onRoundComplete, onRetry, daily, onOpenQuests, onOpenLeagues, keyboardLayout }: { launch: boolean; index: number; text: string; round: number; bestWpm: number; entrance: boolean; meta: LessonMeta; rehearse: () => void; warmup: boolean; leave: () => boolean; discard: () => boolean; onClose: () => void; onRoundComplete: (result: LessonResultData) => void; onRetry: () => void; daily?: DailyLoopSummary | null; onOpenQuests?: () => void; onOpenLeagues?: () => void; keyboardLayout?: KeyboardLayoutId }) {
  const state = useTypingLesson(text, warmup ? 0 : meta.minWpm, warmup ? Infinity : meta.maxMistakes, meta.caseSensitive, round === ROUNDS_PER_LEVEL - 1, onRoundComplete)
  // The actual field owns focus from frame one. A fast typist can break
  // through the animation without us replaying keys or starting a clock.
  const [flight, setFlight] = useState(() => launch ? beatLength() : 0)
  useEffect(() => {
    if (!flight) return
    const timer = window.setTimeout(() => setFlight(0), flight + 160)
    return () => window.clearTimeout(timer)
  }, [flight])
  const mismatch = [...state.input].findIndex((char, i) => char !== text[i])
  const hasError = mismatch >= 0
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [inputNotice, setInputNotice] = useState('')
  const [focused, setFocused] = useState(true)
  useBackGuard(!state.result && (state.hasTyped || state.paused), () => {
    if (!state.paused) state.togglePause()
  })
  // Native dialog close can restore focus while React is still committing.
  // Synchronize the stopwatch too, even if there is no second focus event.
  const restoreTyping = useEffectEvent(() => {
    const field = inputRef.current
    if (!field) return
    field.focus({ preventScroll: true })
    const active = document.activeElement === field && document.hasFocus()
    setFocused(active)
    state.setClockFocus(active)
  })
  const wasPaused = useRef(false)
  useLayoutEffect(() => {
    if (wasPaused.current && !state.paused) restoreTyping()
    wasPaused.current = state.paused
  }, [state.paused])
  function pause() { state.togglePause() }
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.repeat && !state.paused && !state.result) {
        event.preventDefault()
        state.togglePause()
      }
    }
    function interrupt() {
      if (state.hasTyped && !state.paused && !state.result) state.togglePause()
    }
    function visibility() { if (document.hidden) interrupt() }
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', interrupt)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', interrupt)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [state])
  if (state.result && !state.result.passed) return <LessonResult maxMistakes={meta.maxMistakes} goalWpm={meta.minWpm} index={index} xpReward={0} bestBefore={bestWpm} result={state.result} onRetry={onRetry} onContinue={onClose} round={round} onRehearse={rehearse} retryRound daily={daily} onOpenQuests={onOpenQuests} onOpenLeagues={onOpenLeagues}/>

  // Keep the text still on subsequent rounds. The header and keys move around it.
  const step = (delay: number) => entrance
    ? { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { duration: DUR.base, ease: EASE, delay } }
    : { initial: false as const }

  return <motion.main onKeyDownCapture={flight ? () => setFlight(0) : undefined}
    className={entrance ? 'lesson-screen' : 'lesson-screen round-start'} initial={false} animate={{ opacity: 1 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: DUR.quick, ease: EASE }}><div className="lesson-content">
    {!!flight && !state.hasTyped && !state.paused && <div className="flight-screen"
      onMouseDown={event => event.preventDefault()} onClick={() => { setFlight(0); inputRef.current?.focus() }}>
      <Meadow/>
      <RugoLoader round label={`Round ${round + 1} of ${ROUNDS_PER_LEVEL}`}/>
    </div>}
    <motion.div {...step(.02)}>
      <LessonHeader untimed={warmup} paused={state.paused} pause={pause} progress={(round + (warmup ? 0 : state.input.length / text.length)) / ROUNDS_PER_LEVEL * 100} combo={state.combo} wpm={state.wpm} accuracy={state.accuracy} hasTyped={state.hasTyped} hasError={hasError} mistakeCount={state.mistakeCount} maxMistakes={meta.maxMistakes} elapsedMs={state.elapsedMs} bestWpm={bestWpm} milestone={state.milestone} onDismissMilestone={state.dismissMilestone} onClose={pause}/>
    </motion.div>
    <motion.section
      className={`lesson-exercise ${state.paused ? 'is-paused' : ''}`}
      aria-labelledby="exercise-title"
      initial={false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: entrance ? .44 : .28, ease: EASE }}
    >
      <div className="lesson-exercise-heading"><h1 id="exercise-title">{`Chapter ${meta.chapterIndex + 1} · Level ${meta.levelIndex + 1} · ${meta.name}`}</h1><div className="lesson-goals"><span aria-live="polite">Round {round + 1} / {ROUNDS_PER_LEVEL}</span>{warmup ? <span>Untimed rehearsal · No score</span> : <><span>Goal: {meta.minWpm} WPM</span><span className={state.mistakeCount >= meta.maxMistakes - 1 ? 'mistakes-warning' : ''} role="status">Mistakes this round: {state.mistakeCount} / {meta.maxMistakes}</span></>}</div></div>
      <label className="lesson-input-label" htmlFor="lesson-typing">Type the exercise below</label>
      <LessonText text={text} input={state.input} />
      <textarea autoFocus ref={inputRef} id="lesson-typing" className="lesson-typing-input" value={state.input} onChange={e => { setInputNotice(''); state.change(e.target.value) }} onFocus={e => {
        alignCaret(e.currentTarget)
        setFocused(true)
        state.setClockFocus(true)
      }} onBlur={() => {
        setFocused(false)
        state.setClockFocus(false)
      }} onSelect={e => alignCaret(e.currentTarget)}
      onKeyDown={e => {
        if (e.repeat && state.input.length === 0 && e.key.length === 1) {
          e.preventDefault()
          return
        }
        if (['Home', 'End', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.preventDefault()
          return
        }
        alignCaret(e.currentTarget)
        if (!hasError && e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && e.currentTarget.selectionStart === state.input.length && text[state.input.length] === '\t') { e.preventDefault(); state.change(state.input + '\t') } }} onPaste={e => { e.preventDefault(); setInputNotice('Please type the exercise instead of pasting it.') }} onDrop={e => { e.preventDefault(); setInputNotice('Please type the exercise instead of dropping text.') }} disabled={state.paused || state.done} spellCheck={false} autoCapitalize="off" autoComplete="off" aria-describedby="lesson-instructions" />
      <p id="lesson-instructions" className="screen-reader-only">Round {round + 1} of {ROUNDS_PER_LEVEL}. Type: {text.replaceAll('\n', ' [Enter] ').replaceAll('\t', ' [Tab] ')}. Correct mistakes to finish. {warmup ? 'Untimed rehearsal.' : `You may make up to ${meta.maxMistakes} mistakes in this round.`} {state.paused ? 'Lesson paused.' : ''}</p>
      <AnimatePresence>{!focused && !state.paused && !state.done && <motion.p className="lesson-focus-hint" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: DUR.quick }}>Timer paused · Click here to continue</motion.p>}</AnimatePresence>
      {inputNotice && <p className="lesson-input-notice" role="status">{inputNotice}</p>}
      <BreakMenu paused={state.paused} round={round} resume={pause} leave={leave} discard={discard}/>
    </motion.section>
    {hasError && !state.paused && <p className="key-repair" role="status">
      You pressed <kbd>{describeKey(state.input[mismatch])}</kbd>. Press Backspace, then <kbd>{describeKey(text[mismatch])}</kbd>.
    </p>}
    {text[state.input.length] === '\t' && !hasError && !state.paused && <button type="button" className="lesson-insert-tab" onMouseDown={e => e.preventDefault()} onClick={() => { state.change(state.input + '\t'); requestAnimationFrame(() => inputRef.current?.focus()) }}>Insert Tab</button>}
    <motion.div {...step(.16)}><TypingKeyboard input={state.input} hasError={hasError} nextKey={state.done ? undefined : text[state.input.length]} layout={keyboardLayout}/></motion.div>
  </div></motion.main>
}

function LessonRun({ onReplay, userId, edition, saved, index, bestWpm, isFirstClear, serverLesson, onClose, onFinish, onNext, daily, onOpenQuests, onOpenLeagues, keyboardLayout }: LessonProps & { saved: Checkpoint | null }) {
  const store = checkpointStore(userId, edition, index)
  const [retries, setRetries] = useState(saved?.retries ?? { count: 0, seconds: 0, mistakes: {} })
  const [warmup, setWarmup] = useState(false)
  const [rehearsed, setRehearsed] = useState(false)
  const { play } = useSound()
  const [phase, setPhase] = useState<'typing' | 'ready' | 'launch'>('typing')
  function advance() {
    const animate = beatLength() > 0
    play(animate ? 'launch' : 'select')
    setPhase(animate ? 'launch' : 'typing')
    window.scrollTo(0, 0)
  }
  const [saveError, setSaveError] = useState(false)
  const lesson = lessons[index]
  const meta = lessonMeta(index, serverLesson)
  const [bestBefore, setBestBefore] = useState(bestWpm)
  const [xpReward, setXpReward] = useState(isFirstClear ? 20 : 0)
  const [rounds, setRounds] = useState<string[]>(() => saved?.rounds ?? (
    serverLesson && serverLesson.rounds.length >= ROUNDS_PER_LEVEL ? serverLesson.rounds.slice(0, ROUNDS_PER_LEVEL) : createRounds(lesson)))
  const [round, setRound] = useState(saved?.passed.length ?? 0)
  const [attempt, setAttempt] = useState(0)
  const [completedRounds, setCompletedRounds] = useState<LessonResultData[]>(saved?.passed ?? [])
  const [finalResult, setFinalResult] = useState<LessonResultData | null>(null)
  function completeRound(result: LessonResultData) {
    if (warmup) {
      setRehearsed(true)
      return
    }
    if (!result.passed) {
      const updated = recordRetry(retries, result)
      setRetries(updated)
      setSaveError(!store.save({ savedAt: Date.now(), rounds, passed: completedRounds, retries: updated }))
      return
    }
    const next = [...completedRounds, result]
    if (next.length === ROUNDS_PER_LEVEL) {
      const final = aggregateRounds(next)
      store.clear()
      setFinalResult(final)
      onFinish(index, final.seconds + retries.seconds, final.wpm, final.accuracy)
    } else {
      setSaveError(!store.save({ savedAt: Date.now(), rounds, passed: next, retries }))
      setPhase('ready')
      setCompletedRounds(next)
      setRound(round + 1)
      setAttempt(0)
    }
  }
  function leave() {
    if (!store.save({ savedAt: Date.now(), rounds, passed: completedRounds, retries })) return false
    onClose()
    return true
  }
  function discard() {
    if (!store.clear() && store.read()) return false
    onClose()
    return true
  }
  function retryRound(untimed = false) {
    setPhase('typing')
    setWarmup(untimed)
    setRehearsed(false)
    setAttempt(value => value + 1)
    window.scrollTo(0, 0)
  }
  function retryLevel() {
    setPhase('typing')
    onReplay()
    setRetries({ count: 0, seconds: 0, mistakes: {} })
    setSaveError(false)
    setBestBefore(bestWpm); setXpReward(0); setRounds(createRounds(lesson)); setCompletedRounds([]); setRound(0); setAttempt(0); setFinalResult(null); window.scrollTo(0, 0)
  }
  if (rehearsed) return <main className="rehearsal-break">
    <section className="run-card">
      <small>Rehearsal complete</small>
      <h1>Ready for round {round + 1}?</h1>
      <p>Same line, this time at {meta.minWpm} WPM. Your {round} passed rounds stay with you.</p>
      <button className="run-primary" autoFocus onClick={() => retryRound()}>Retry round</button>
      <button onClick={() => retryRound(true)}>Practice again</button>
      <button onClick={onClose}>Leave lesson</button>
    </section>
  </main>
  if (phase === 'ready') return <RoundReady name={meta.name} preview={rounds[round]} passed={completedRounds} saved={!saveError} start={advance} close={onClose}/>
  if (finalResult) return <LessonResult maxMistakes={meta.maxMistakes} goalWpm={meta.minWpm} index={index} xpReward={xpReward} bestBefore={bestBefore} retries={retries} result={finalResult} onRetry={retryLevel} onContinue={onClose} onNext={onNext} daily={daily} onOpenQuests={onOpenQuests} onOpenLeagues={onOpenLeagues}/>
  return <>
    {saveError && <p role="alert" className="storage-notice">Couldn’t save this round on this device. Keep the lesson open.</p>}
    <RoundAttempt launch={phase === 'launch'} leave={leave} discard={discard} key={`${round}-${attempt}`} index={index} text={rounds[round]} round={round} bestWpm={bestBefore} entrance={round === 0 && attempt === 0} meta={meta} onClose={onClose} onRoundComplete={completeRound} onRetry={() => retryRound()} rehearse={() => retryRound(true)} warmup={warmup} daily={daily} onOpenQuests={onOpenQuests} onOpenLeagues={onOpenLeagues} keyboardLayout={keyboardLayout}/>
  </>
}

export function Lesson(props: LessonProps) {
  const [saved] = useState(() => checkpointStore(props.userId, props.edition, props.index).read())
  const meta = lessonMeta(props.index, props.serverLesson)
  const preview = <p className="round-preview">{ROUNDS_PER_LEVEL} rounds · {meta.minWpm} WPM · Up to {meta.maxMistakes} mistakes per round<br/>Passed rounds save on this device.</p>
  const [showIntro, setShowIntro] = useState(Boolean(props.showIntro && !saved))
  return <>
    {showIntro
      ? props.index === 0
        ? <HomeRowIntro key="intro" preview={preview} onStart={() => setShowIntro(false)} onClose={props.onClose}/>
        : <ChapterIntro key="intro" preview={preview} lessonIndex={props.index} onStart={() => setShowIntro(false)} onClose={props.onClose}/>
      : <LessonRun saved={saved} key="run" {...props}/>}
  </>
}
