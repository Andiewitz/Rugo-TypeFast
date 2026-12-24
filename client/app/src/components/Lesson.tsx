import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { lessons } from '../progress'
import { LessonResult } from './lesson/LessonResult'
import { LessonHeader } from './lesson/LessonHeader'
import { HomeRowIntro } from './lesson/HomeRowIntro'
import { ChapterIntro } from './lesson/ChapterIntro'
import { alignCaret } from './lesson/edits'
import { RoundReady } from './lesson/RoundReady'
import { describeKey } from './lesson/mistakes'
import { displayLessonCharacter } from './lesson/characters'
import { TypingKeyboard } from './lesson/TypingKeyboard'
import { useTypingLesson, type LessonResultData } from './lesson/useTypingLesson'
import { createRounds, ROUNDS_PER_LEVEL } from './lesson/rounds'
import type { ServerLesson } from '../progressSync'
import { lessons as bundledLessons } from '../curriculum'
import { aggregateRounds } from './lesson/aggregateRounds'
import { DUR, EASE } from '../motion/tokens'
import type { DailyLoopSummary } from '../dailyLoop.ts'
import type { KeyboardLayoutId } from '../keyboardLayouts.ts'
import { checkpointStore, type Checkpoint } from './lesson/checkpoint'
import { BreakMenu } from './lesson/BreakMenu'
import './lesson/Lesson.css'

type LessonProps = { userId: string; edition: string; index: number; bestWpm: number; isFirstClear: boolean; showIntro?: boolean; serverLesson?: ServerLesson | null; onNext?: () => void; onClose: () => void; onFinish: (index: number, seconds: number, wpm: number, accuracy: number) => void; daily?: DailyLoopSummary | null; onOpenQuests?: () => void; onOpenLeagues?: () => void; keyboardLayout?: KeyboardLayoutId }

type LessonMeta = { minWpm: number; maxMistakes: number; caseSensitive: boolean; name: string; chapterIndex: number; levelIndex: number }

function lessonMeta(index: number, serverLesson?: ServerLesson | null): LessonMeta {
  if (serverLesson && serverLesson.chapter_index === Math.floor(index / 5) && serverLesson.level_index === index % 5) {
    return { minWpm: serverLesson.min_wpm, maxMistakes: serverLesson.max_mistakes, caseSensitive: serverLesson.case_sensitive, name: serverLesson.name, chapterIndex: serverLesson.chapter_index, levelIndex: serverLesson.level_index }
  }
  const bundled = bundledLessons[index]
  return { minWpm: bundled.minWpm, maxMistakes: bundled.maxMistakes, caseSensitive: bundled.caseSensitive, name: bundled.name, chapterIndex: bundled.chapterIndex, levelIndex: bundled.levelIndex }
}

// Only the newest character animates, so a long exercise never repaints its
// whole text on each keystroke.
function LessonText({ text, input }: { text: string; input: string }) {
  return <div className="lesson-text" aria-hidden="true">{[...text].map((char, i) => {
    const newest = i === input.length - 1
    const className = i < input.length
      ? `${char === input[i] ? 'typed-correct' : 'typed-error'}${newest ? (char === input[i] ? ' just-typed' : ' just-mistyped') : ''}`
      : i === input.length ? 'typing-cursor' : ''
    const pop = newest && char.trim() !== ''
    return <span key={i} className={className}>{pop ? <i className="char-pop">{displayLessonCharacter(char)}</i> : displayLessonCharacter(char)}</span>
  })}</div>
}

function RoundAttempt({ index, text, round, bestWpm, entrance, meta, leave, discard, onClose, onRoundComplete, onRetry, daily, onOpenQuests, onOpenLeagues, keyboardLayout }: { index: number; text: string; round: number; bestWpm: number; entrance: boolean; meta: LessonMeta; leave: () => boolean; discard: () => boolean; onClose: () => void; onRoundComplete: (result: LessonResultData) => void; onRetry: () => void; daily?: DailyLoopSummary | null; onOpenQuests?: () => void; onOpenLeagues?: () => void; keyboardLayout?: KeyboardLayoutId }) {
  const state = useTypingLesson(text, meta.minWpm, meta.maxMistakes, meta.caseSensitive, round === ROUNDS_PER_LEVEL - 1, onRoundComplete)
  const mismatch = [...state.input].findIndex((char, i) => char !== text[i])
  const hasError = mismatch >= 0
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [inputNotice, setInputNotice] = useState('')
  const [focused, setFocused] = useState(true)
  useEffect(() => { inputRef.current?.focus() }, [])
  function pause() { const wasPaused = state.paused; state.togglePause(); if (wasPaused) requestAnimationFrame(() => inputRef.current?.focus()) }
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
  if (state.result && !state.result.passed) return <LessonResult maxMistakes={meta.maxMistakes} goalWpm={meta.minWpm} index={index} xpReward={0} bestBefore={bestWpm} result={state.result} onRetry={onRetry} onContinue={onClose} retryRound daily={daily} onOpenQuests={onOpenQuests} onOpenLeagues={onOpenLeagues}/>

  // The first round assembles itself piece by piece. Later rounds swap in as a
  // single unit so the rhythm of typing is not interrupted by choreography.
  const step = (delay: number) => entrance
    ? { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { duration: DUR.base, ease: EASE, delay } }
    : { initial: false as const }

  return <motion.main className="lesson-screen" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: DUR.quick, ease: EASE }}><div className="lesson-content">
    <motion.div {...step(.02)}>
      <LessonHeader paused={state.paused} pause={pause} progress={(round + state.input.length / text.length) / ROUNDS_PER_LEVEL * 100} combo={state.combo} wpm={state.wpm} accuracy={state.accuracy} hasTyped={state.hasTyped} hasError={hasError} mistakeCount={state.mistakeCount} maxMistakes={meta.maxMistakes} elapsedMs={state.elapsedMs} bestWpm={bestWpm} milestone={state.milestone} onDismissMilestone={state.dismissMilestone} onClose={pause}/>
    </motion.div>
    <motion.section
      className={`lesson-exercise ${state.paused ? 'is-paused' : ''}`}
      aria-labelledby="exercise-title"
      initial={entrance ? { opacity: 0, y: 24, scale: .985 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: entrance ? .44 : .28, ease: EASE }}
    >
      <div className="lesson-exercise-heading"><h1 id="exercise-title">{`Chapter ${meta.chapterIndex + 1} · Level ${meta.levelIndex + 1} · ${meta.name}`}</h1><div className="lesson-goals"><span aria-live="polite">Round {round + 1} / {ROUNDS_PER_LEVEL}</span><span>Goal: {meta.minWpm} WPM</span><span className={state.mistakeCount >= meta.maxMistakes - 1 ? 'mistakes-warning' : ''} role="status">Mistakes this round: {state.mistakeCount} / {meta.maxMistakes}</span></div></div>
      <label className="lesson-input-label" htmlFor="lesson-typing">Type the exercise below</label>
      <LessonText text={text} input={state.input} />
      <textarea ref={inputRef} id="lesson-typing" className="lesson-typing-input" value={state.input} onChange={e => { setInputNotice(''); state.change(e.target.value) }} onFocus={e => {
        alignCaret(e.currentTarget)
        setFocused(true)
        state.setClockFocus(true)
      }} onBlur={() => {
        setFocused(false)
        state.setClockFocus(false)
      }} onSelect={e => alignCaret(e.currentTarget)}
      onKeyDown={e => {
        if (['Home', 'End', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.preventDefault()
          return
        }
        alignCaret(e.currentTarget)
        if (!hasError && e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && e.currentTarget.selectionStart === state.input.length && text[state.input.length] === '\t') { e.preventDefault(); state.change(state.input + '\t') } }} onPaste={e => { e.preventDefault(); setInputNotice('Please type the exercise instead of pasting it.') }} onDrop={e => { e.preventDefault(); setInputNotice('Please type the exercise instead of dropping text.') }} disabled={state.paused || state.done} spellCheck={false} autoCapitalize="off" autoComplete="off" aria-describedby="lesson-instructions" />
      <p id="lesson-instructions" className="screen-reader-only">Round {round + 1} of {ROUNDS_PER_LEVEL}. Type: {text.replaceAll('\n', ' [Enter] ').replaceAll('\t', ' [Tab] ')}. Correct mistakes to finish. You may make up to {meta.maxMistakes} mistakes in this round. {state.paused ? 'Lesson paused.' : ''}</p>
      <AnimatePresence>{!focused && !state.paused && !state.done && <motion.p className="lesson-focus-hint" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: DUR.quick }}>Timer paused · Click here to continue</motion.p>}</AnimatePresence>
      {inputNotice && <p className="lesson-input-notice" role="status">{inputNotice}</p>}
      {state.paused && <BreakMenu round={round} resume={pause} leave={leave} discard={discard}/>}
    </motion.section>
    {hasError && !state.paused && <p className="key-repair" role="status">
      You pressed <kbd>{describeKey(state.input[mismatch])}</kbd>. Press Backspace, then <kbd>{describeKey(text[mismatch])}</kbd>.
    </p>}
    {text[state.input.length] === '\t' && !hasError && !state.paused && <button type="button" className="lesson-insert-tab" onMouseDown={e => e.preventDefault()} onClick={() => { state.change(state.input + '\t'); requestAnimationFrame(() => inputRef.current?.focus()) }}>Insert Tab</button>}
    <motion.div {...step(.16)}><TypingKeyboard hasError={hasError} nextKey={state.done ? undefined : text[state.input.length]} layout={keyboardLayout}/></motion.div>
  </div></motion.main>
}

function LessonRun({ userId, edition, saved, index, bestWpm, isFirstClear, serverLesson, onClose, onFinish, onNext, daily, onOpenQuests, onOpenLeagues, keyboardLayout }: LessonProps & { saved: Checkpoint | null }) {
  const store = checkpointStore(userId, edition, index)
  const [ready, setReady] = useState(false)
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
    const next = [...completedRounds, result]
    if (next.length === ROUNDS_PER_LEVEL) {
      const final = aggregateRounds(next)
      store.clear()
      setFinalResult(final)
      onFinish(index, final.seconds, final.wpm, final.accuracy)
    } else {
      setSaveError(!store.save({ rounds, passed: next }))
      setReady(true)
      setCompletedRounds(next)
      setRound(round + 1)
      setAttempt(0)
    }
  }
  function leave() {
    if (!store.save({ rounds, passed: completedRounds })) return false
    onClose()
    return true
  }
  function discard() {
    if (!store.clear() && store.read()) return false
    onClose()
    return true
  }
  function retryRound() {
    const candidates = createRounds(lesson)
    setRounds(old => {
      const replacement = candidates.find(text => !old.includes(text)) || candidates.find(text => text !== old[round]) || old[round]
      return old.map((text, i) => i === round ? replacement : text)
    })
    setAttempt(value => value + 1)
    window.scrollTo(0, 0)
  }
  function retryLevel() {
    setBestBefore(bestWpm); setXpReward(0); setRounds(createRounds(lesson)); setCompletedRounds([]); setRound(0); setAttempt(0); setFinalResult(null); window.scrollTo(0, 0)
  }
  if (ready) return <RoundReady passed={completedRounds} saved={!saveError} start={() => setReady(false)} close={onClose}/>
  if (finalResult) return <LessonResult maxMistakes={meta.maxMistakes} goalWpm={meta.minWpm} index={index} xpReward={xpReward} bestBefore={bestBefore} result={finalResult} onRetry={retryLevel} onContinue={onClose} onNext={onNext} daily={daily} onOpenQuests={onOpenQuests} onOpenLeagues={onOpenLeagues}/>
  return <>
    {saveError && <p role="alert" className="storage-notice">Couldn’t save this round on this device. Keep the lesson open.</p>}
    <RoundAttempt leave={leave} discard={discard} key={`${round}-${attempt}`} index={index} text={rounds[round]} round={round} bestWpm={bestBefore} entrance={round === 0 && attempt === 0} meta={meta} onClose={onClose} onRoundComplete={completeRound} onRetry={retryRound} daily={daily} onOpenQuests={onOpenQuests} onOpenLeagues={onOpenLeagues} keyboardLayout={keyboardLayout}/>
  </>
}

export function Lesson(props: LessonProps) {
  const [saved] = useState(() => checkpointStore(props.userId, props.edition, props.index).read())
  const [showIntro, setShowIntro] = useState(Boolean(props.showIntro && !saved))
  return <AnimatePresence mode="wait" initial={false}>
    {showIntro
      ? props.index === 0
        ? <HomeRowIntro key="intro" onStart={() => setShowIntro(false)} onClose={props.onClose}/>
        : <ChapterIntro key="intro" lessonIndex={props.index} onStart={() => setShowIntro(false)} onClose={props.onClose}/>
      : <LessonRun saved={saved} key="run" {...props}/>}
  </AnimatePresence>
}
