import { Mascot } from '../Mascot'
import { ROUNDS_PER_LEVEL } from './rounds'
import type { LessonResultData } from './useTypingLesson'

type Props = {
  passed: LessonResultData[]
  saved: boolean
  start: () => void
  close: () => void
}

export function RoundReady({ passed, saved, start, close }: Props) {
  const last = passed.at(-1)!
  const count = passed.length
  return <main className="round-break">
    <section className="run-card" aria-labelledby="round-title">
      <Mascot mood="celebrate"/>
      <small>{count} of {ROUNDS_PER_LEVEL} rounds complete</small>
      <div className="round-track" aria-hidden="true">
        {Array.from({length: ROUNDS_PER_LEVEL}, (_, i) => <i key={i} className={i < count ? 'passed' : ''}/>)}
      </div>
      <h1 id="round-title">{count === 5 ? 'Halfway there!' : count === 9 ? 'One last round!' : 'Round cleared!'}</h1>
      <p>{last.wpm} WPM · {last.accuracy}% accuracy</p>
      <button className="run-primary" autoFocus onKeyDown={e => {
        // Ignore a trailing space or a held key from the previous line.
        if (e.key === ' ' || e.repeat) e.preventDefault()
      }} onClick={start}>Start round {count + 1} <kbd>Enter</kbd></button>
      {saved ? <button onClick={close}>Save &amp; leave</button>
        : <p role="alert">Device storage unavailable. Stay here to keep your progress.</p>}
    </section>
  </main>
}
