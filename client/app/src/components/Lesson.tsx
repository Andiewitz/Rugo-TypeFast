import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { lessons } from '../progress'
import { LessonResult } from './lesson/LessonResult'
import { LessonHeader } from './lesson/LessonHeader'
import { HomeRowIntro } from './lesson/HomeRowIntro'
import { ChapterIntro } from './lesson/ChapterIntro'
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
import './lesson/Lesson.css'

type LessonProps = { index: number; bestWpm: number; isFirstClear: boolean; showIntro?: boolean; serverLesson?: ServerLesson | null; onNext?: () => void; onClose: () => void; onFinish: (index: number, seconds: number, wpm: number, accuracy: number) => void; daily?: DailyLoopSummary | null; onOpenQuests?: () => void; onOpenLeagues?: () => void; keyboardLayout?: KeyboardLayoutId }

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

function RoundAttempt({ index, text, round, bestWpm, entrance, meta, onClose, onRoundComplete, onRetry, daily, onOpenQuests, onOpenLeagues, keyboardLayout }: { index: number; text: string; round: number; bestWpm: number; entrance: boolean; meta: LessonMeta; onClose: () => void; onRoundComplete: (result: LessonResultData) => void; onRetry: () => void; daily?: DailyLoopSummary | null; onOpenQuests?: () => void; onOpenLeagues?: () => void; keyboardLayout?: KeyboardLayoutId }) {
  const state = useTypingLesson(text, meta.minWpm, meta.maxMistakes, meta.caseSensitive, round === ROUNDS_PER_LEVEL - 1, onRoundComplete)
  const hasError = [...state.input].some((char, i) => char !== text[i])
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [inputNotice, setInputNotice] = useState('')
  const [shake, setShake] = useState(false)
  const [focused, setFocused] = useState(true)
  const previousMistakes = useRef(state.mistakeCount)
  useEffect(() => { inputRef.current?.focus() }, [])
  useEffect(() => {
    if (state.mistakeCount <= previousMistakes.current) { previousMistakes.current = state.mistakeCount; return }
    previousMistakes.current = state.mistakeCount
    setShake(true)
    const timer = window.setTimeout(() => setShake(false), 300)
    return () => window.clearTimeout(timer)
  }, [state.mistakeCount])
  function pause() { const wasPaused = state.paused; state.togglePause(); if (wasPaused) requestAnimationFrame(() => inputRef.current?.focus()) }
  if (state.result && !state.result.passed) return <LessonResult maxMistakes={meta.maxMistakes} goalWpm={meta.minWpm} index={index} xpReward={0} bestBefore={bestWpm} result={state.result} onRetry={onRetry} onContinue={onClose} retryRound daily={daily} onOpenQuests={onOpenQuests} onOpenLeagues={onOpenLeagues}/>

  // The first round assembles itself piece by piece. Later rounds swap in as a
  // single unit so the rhythm of typing is not interrupted by choreography.
  const step = (delay: number) => entrance
    ? { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { duration: DUR.base, ease: EASE, delay } }
    : { initial: false as const }

  return <motion.main className="lesson-screen" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: DUR.quick, ease: EASE }}><div className="lesson-content">
    <motion.div {...step(.02)}>
      <LessonHeader progress={(round + state.input.length / text.length) / ROUNDS_PER_LEVEL * 100} combo={state.combo} wpm={state.wpm} accuracy={state.accuracy} hasTyped={state.hasTyped} hasError={hasError} mistakeCount={state.mistakeCount} maxMistakes={meta.maxMistakes} elapsedMs={state.elapsedMs} bestWpm={bestWpm} milestone={state.milestone} onDismissMilestone={state.dismissMilestone} onClose={onClose}/>
    </motion.div>
    <motion.section
      className={`lesson-exercise ${state.paused ? 'is-paused' : ''}`}
      aria-labelledby="exercise-title"
      initial={entrance ? { opacity: 0, y: 24, scale: .985 } : false}
      animate={{ x: shake ? [0, -6, 6, -4, 0] : 0, opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: entrance ? .44 : .28, ease: EASE }}
    >
      <div className="lesson-exercise-heading"><h1 id="exercise-title">{`Chapter ${meta.chapterIndex + 1} · Level ${meta.levelIndex + 1} · ${meta.name}`}</h1><div className="lesson-goals"><span aria-live="polite">Round {round + 1} / {ROUNDS_PER_LEVEL}</span><span>Goal: {meta.minWpm} WPM</span><span className={state.mistakeCount >= meta.maxMistakes - 1 ? 'mistakes-warning' : ''} role="status">Mistakes this round: {state.mistakeCount} / {meta.maxMistakes}</span></div></div>
      <label className="lesson-input-label" htmlFor="lesson-typing">Type the exercise below</label>
      <LessonText text={text} input={state.input} />
      <textarea ref={inputRef} id="lesson-typing" className="lesson-typing-input" value={state.input} onChange={e => { setInputNotice(''); state.change(e.target.value) }} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onKeyDown={e => { if (!hasError && e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && e.currentTarget.selectionStart === state.input.length && text[state.input.length] === '\t') { e.preventDefault(); state.change(state.input + '\t') } }} onPaste={e => { e.preventDefault(); setInputNotice('Please type the exercise instead of pasting it.') }} onDrop={e => { e.preventDefault(); setInputNotice('Please type the exercise instead of dropping text.') }} disabled={state.paused || state.done} spellCheck={false} autoCapitalize="off" autoComplete="off" aria-describedby="lesson-instructions" />
      <p id="lesson-instructions" className="screen-reader-only">Round {round + 1} of {ROUNDS_PER_LEVEL}. Type: {text.replaceAll('\n', ' [Enter] ').replaceAll('\t', ' [Tab] ')}. Correct mistakes to finish. You may make up to {meta.maxMistakes} mistakes in this round. {state.paused ? 'Lesson paused.' : ''}</p>
      <AnimatePresence>{!focused && !state.paused && !state.done && <motion.p className="lesson-focus-hint" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: DUR.quick }}>Click the exercise to keep typing</motion.p>}</AnimatePresence>
      {inputNotice && <p className="lesson-input-notice" role="status">{inputNotice}</p>}
      <AnimatePresence>{state.paused && <motion.div className="lesson-paused" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.quick }}><motion.div className="lesson-paused-card" initial={{ scale: .94, y: 8 }} animate={{ scale: 1, y: 0 }} exit={{ scale: .96 }} transition={{ duration: DUR.base, ease: EASE }}><strong>Lesson paused</strong><button type="button" onClick={pause}>Resume lesson</button></motion.div></motion.div>}</AnimatePresence>
    </motion.section>
    {text[state.input.length] === '\t' && !hasError && !state.paused && <button type="button" className="lesson-insert-tab" onMouseDown={e => e.preventDefault()} onClick={() => { state.change(state.input + '\t'); requestAnimationFrame(() => inputRef.current?.focus()) }}>Insert Tab</button>}
    <motion.div {...step(.16)}><TypingKeyboard hasError={hasError} nextKey={state.done ? undefined : text[state.input.length]} layout={keyboardLayout}/></motion.div>
  </div><motion.footer className="lesson-actions" {...step(.2)}><button type="button" className="lesson-pause-button" onClick={pause} disabled={state.done}>{state.paused ? 'Resume' : 'Pause'}</button></motion.footer></motion.main>
}

function LessonRun({ index, bestWpm, isFirstClear, serverLesson, onClose, onFinish, onNext, daily, onOpenQuests, onOpenLeagues, keyboardLayout }: LessonProps) {
  const lesson = lessons[index]
  const meta = lessonMeta(index, serverLesson)
  const [bestBefore, setBestBefore] = useState(bestWpm)
  const [xpReward, setXpReward] = useState(isFirstClear ? 20 : 0)
  const [rounds, setRounds] = useState<string[]>(() =>
    serverLesson && serverLesson.rounds.length >= ROUNDS_PER_LEVEL ? serverLesson.rounds.slice(0, ROUNDS_PER_LEVEL) : createRounds(lesson))
  const [round, setRound] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [completedRounds, setCompletedRounds] = useState<LessonResultData[]>([])
  const [finalResult, setFinalResult] = useState<LessonResultData | null>(null)
  function completeRound(result: LessonResultData) {
    const next = [...completedRounds, result]
    if (next.length === ROUNDS_PER_LEVEL) {
      const final = aggregateRounds(next)
      setFinalResult(final)
      onFinish(index, final.seconds, final.wpm, final.accuracy)
    } else { setCompletedRounds(next); setRound(round + 1); setAttempt(0) }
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
  if (finalResult) return <LessonResult maxMistakes={meta.maxMistakes} goalWpm={meta.minWpm} index={index} xpReward={xpReward} bestBefore={bestBefore} result={finalResult} onRetry={retryLevel} onContinue={onClose} onNext={onNext} daily={daily} onOpenQuests={onOpenQuests} onOpenLeagues={onOpenLeagues}/>
  return <AnimatePresence mode="wait" initial={false}>
    <RoundAttempt key={`${round}-${attempt}`} index={index} text={rounds[round]} round={round} bestWpm={bestBefore} entrance={round === 0 && attempt === 0} meta={meta} onClose={onClose} onRoundComplete={completeRound} onRetry={retryRound} daily={daily} onOpenQuests={onOpenQuests} onOpenLeagues={onOpenLeagues} keyboardLayout={keyboardLayout}/>
  </AnimatePresence>
}

export function Lesson(props: LessonProps) {
  const [showIntro, setShowIntro] = useState(Boolean(props.showIntro))
  return <AnimatePresence mode="wait" initial={false}>
    {showIntro
      ? props.index === 0
        ? <HomeRowIntro key="intro" onStart={() => setShowIntro(false)} onClose={props.onClose}/>
        : <ChapterIntro key="intro" lessonIndex={props.index} onStart={() => setShowIntro(false)} onClose={props.onClose}/>
      : <LessonRun key="run" {...props}/>}
  </AnimatePresence>
}
