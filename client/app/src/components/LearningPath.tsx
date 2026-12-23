import { useEffect, useRef, useState } from 'react'
import { chapters, lessons, LEVELS_PER_CHAPTER } from '../curriculum'
import { readOnboarding } from '../onboarding'
import { Mascot } from './Mascot'
import { Meadow } from './Meadow'
import { LevelNode } from './LevelNode'
import { greetingExpressions } from './mascot/expressions'
import { useSound } from '../sound/SoundProvider'
import './LearningPath.css'

type PathProps = {
  completed: number
  stars: number[]
  unearnedLevels: number[]
  justCleared: number | null
  start: (index: number) => void
  hasLegacy: boolean
}

export function LearningPath({ completed, stars, unearnedLevels, justCleared, start, hasLegacy }: PathProps) {
  const { play } = useSound()
  const [pose, setPose] = useState(0)
  const [recommendation] = useState(() => readOnboarding()?.recommendedIndex ?? 0)
  const active = Math.min(completed || recommendation, lessons.length - 1)
  const currentChapter = Math.floor(active / LEVELS_PER_CHAPTER)
  const current = useRef<HTMLElement>(null)
  useEffect(() => {
    if (currentChapter || justCleared !== null) current.current?.scrollIntoView({block:'start'})
  }, [currentChapter, justCleared])

  return <main id="learn" className="learning"><div className="path chapter-path">
    {hasLegacy && <p className="course-migration-note">The course now has more levels. Your previous progress, XP, and records are saved on this device.</p>}
    {chapters.map((chapter, chapterIndex) => {
      const first = chapterIndex * LEVELS_PER_CHAPTER
      const activeChapter = chapterIndex === currentChapter
      const locked = first > completed && !activeChapter
      const cleared = chapter.drills.filter((_,i) => first+i < completed && !unearnedLevels.includes(first+i)).length
      const expression = greetingExpressions[pose]
      return <section className="trail" key={chapter.title} ref={activeChapter ? current : null} aria-labelledby={`chapter-${chapterIndex}`}>
        <header className={activeChapter ? 'trail-banner' : 'trail-divider'}>
          {activeChapter && <Meadow/>}
          <div>
            <span>Chapter {chapterIndex+1} · {chapter.difficulty}/10 difficulty</span>
            <h2 id={`chapter-${chapterIndex}`}>{chapter.title}</h2>
            <strong>{locked ? 'Locked' : activeChapter && recommendation > completed ? 'Recommended for you' :
              cleared === chapter.drills.length ? 'Complete' : `${cleared} of ${chapter.drills.length} levels complete`}</strong>
          </div>
          {activeChapter && <button className="trail-coach" aria-label="Show next Rugo expression" onClick={() => {
            play('select')
            setPose((pose+1) % greetingExpressions.length)
          }}>
            <Mascot mood={pose ? expression.mood : justCleared !== null ? 'celebrate' : 'happy'}/>
            <span className="screen-reader-only" aria-live="polite">{expression.message}</span>
          </button>}
        </header>
        <div className="trail-levels">
          {chapter.drills.map((drill, i) => {
            const index = first+i
            return <LevelNode key={drill.name} index={index} stars={stars[index] || 0} start={start}
              current={index === active && completed < lessons.length}
              done={index < completed && !unearnedLevels.includes(index)}
              available={index <= completed || index === active} justCleared={justCleared === index}/>
          })}
        </div>
      </section>
    })}
  </div></main>
}
