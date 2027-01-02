import { useState } from 'react'
import { chapters, lessons, LEVELS_PER_CHAPTER } from '../curriculum'
import { CoachPicker } from './coach/CoachPicker'
import { Coach } from './coach/Coach'
import { useCoach } from './coach/selection'
import { cast } from './coach/cast'
import { Meadow } from './Meadow'
import { LevelNode } from './LevelNode'
import { greetingExpressions } from './mascot/expressions'
import { useSound } from '../sound/SoundProvider'
import './LearningPath.css'

type PathProps = {
  guest: boolean
  recent: number | null
  resume: (index: number) => number | undefined
  active: number
  completed: number
  stars: number[]
  unearnedLevels: number[]
  justCleared: number | null
  start: (index: number) => void
  hasLegacy: boolean
}

export function LearningPath({ guest, recent, resume, active, completed, stars, unearnedLevels, justCleared, start, hasLegacy }: PathProps) {
  const { current } = useCoach()
  const currentChapter = Math.floor(active / LEVELS_PER_CHAPTER)
  const [selected, select] = useState<number | null>(null)
  const chapterShown = selected ?? currentChapter
  const graduated = completed === lessons.length && !unearnedLevels.length
  const review = stars.indexOf(Math.min(...stars))

  return <main id="learn" className="learning"><div className="path chapter-path">
    {hasLegacy && <p className="course-migration-note">The course now has more levels. Your previous progress, XP, and records are saved on this device.</p>}
    {recent !== null && <button className="continue-run" onClick={() => start(recent)}>
      <span>Saved on this device · Round {resume(recent)} of 10</span>
      <strong>Continue {lessons[recent].name} →</strong>
    </button>}
    <div className="chapter-picker">
      <select value={chapterShown} aria-label="Browse chapters" onChange={e => select(Number(e.target.value))}>
        {chapters.map((chapter,i) => <option key={chapter.title} value={i}>
          {i+1} · {chapter.title}{i === currentChapter ? ' · Current' : i * LEVELS_PER_CHAPTER > completed ? ' · Locked' : ''}
        </option>)}
      </select>
      <CoachPicker/>
      {chapterShown === currentChapter && active % LEVELS_PER_CHAPTER >= 2 && !graduated && recent === null &&
        <button className="jump-current" onClick={() => document.querySelector<HTMLButtonElement>('.next-stop')?.focus()}>My lesson ↓</button>}
      {chapterShown !== currentChapter && <button onClick={() => select(null)}>Back to my lesson</button>}
    </div>
    {chapters.map((chapter, chapterIndex) => {
      if (chapterIndex !== chapterShown) return null
      const first = chapterIndex * LEVELS_PER_CHAPTER
      const activeChapter = chapterIndex === currentChapter
      const locked = first > completed && !activeChapter
      const cleared = chapter.drills.filter((_,i) => first+i < completed && !unearnedLevels.includes(first+i)).length
      return <section className="trail" key={chapter.title} aria-labelledby={`chapter-${chapterIndex}`}>
        <header className={activeChapter ? 'trail-banner' : 'trail-divider'}>
          {activeChapter && <Meadow/>}
          <div>
            <span>Chapter {chapterIndex+1} · {chapter.difficulty}/10 difficulty</span>
            <h2 id={`chapter-${chapterIndex}`}>{chapter.title}</h2>
            <strong>{locked ? 'Locked' : activeChapter && active > completed ? 'Recommended for you' :
              cleared === chapter.drills.length ? 'Complete' : `${cleared} of ${chapter.drills.length} levels complete`}</strong>
          </div>
          {activeChapter && <TrailCoach key={current} celebrate={justCleared !== null}/>}
        </header>
        {activeChapter && graduated && <section className="course-recap">
          <h2>You finished all {lessons.length} levels!</h2>
          <p>{stars.reduce((total, n) => total + n, 0)} of {lessons.length * 3} stars · Your course is complete.</p>
          {review >= 0 && <button className="primary-button" onClick={() => start(review)}>Review {lessons[review].name}</button>}
        </section>}
        <div className="trail-levels">
          {chapter.drills.map((drill, i) => {
            const index = first+i
            return <LevelNode guest={guest} key={drill.name} index={index} stars={stars[index] || 0} start={start}
              resume={resume(index)} current={index === active && completed < lessons.length}
              done={index < completed && !unearnedLevels.includes(index)}
              available={index <= completed || index === active} justCleared={justCleared === index}/>
          })}
        </div>
      </section>
    })}
  </div></main>
}

function TrailCoach({ celebrate }: { celebrate: boolean }) {
  const { current } = useCoach()
  const { play } = useSound()
  const [pose, setPose] = useState(0)
  const expression = greetingExpressions[pose]
  return <button data-own-sound className="trail-coach" aria-label={`Show next ${current} expression`} onClick={() => {
    const next = (pose + 1) % greetingExpressions.length
    play({ kind: 'greet', coach: current, mood: greetingExpressions[next].mood })
    setPose(next)
  }}>
    <Coach key={pose} mood={pose ? expression.mood : celebrate ? 'celebrate' : 'happy'}/>
    <span className="screen-reader-only" aria-live="polite">
      {expression.mood === 'happy' ? cast[current].greeting : expression.message}
    </span>
  </button>
}
