import { Icon } from '../Icon'
import { Mascot } from '../Mascot'
import { ROUNDS_PER_LEVEL } from './rounds'
import { LessonText } from './LessonText'
import type { LessonResultData } from './useTypingLesson'

type Props = {
  passed: LessonResultData[]
  saved: boolean
  preview: string
  name: string
  start: () => void
  close: () => void
}

export function RoundReady({ passed, saved, start, close, preview, name }: Props) {
  const last = passed.at(-1)!
  const count = passed.length
  const title = count === 5 ? 'Halfway there!' : count === 9 ? 'One last round!' : 'Round cleared!'
  return <main className="lesson-screen round-break">
    <div className="lesson-content">
      <header className="round-status">
        <strong>{name}</strong>
        <span>{count} of {ROUNDS_PER_LEVEL} rounds complete</span>
      </header>
      <div className="round-track" aria-hidden="true">
        {Array.from({length: ROUNDS_PER_LEVEL}, (_, i) => <i key={i}
          className={i < count ? 'passed' : ''} data-latest={i === count - 1 || undefined}/>)}
      </div>
      <div className="round-summary">
        <div className="round-cheer"><Mascot mood="celebrate"/></div>
        <div>
          <h1 id="round-title">{title}</h1>
          <p>{last.wpm} WPM · {last.accuracy}% accuracy · {Math.round(last.seconds)}s</p>
        </div>
      </div>
      <section className="lesson-exercise">
        <h2>Up next · Round {count + 1} of {ROUNDS_PER_LEVEL}</h2>
        <LessonText text={preview} input=""/>
        <span className="screen-reader-only">{preview}</span>
      </section>
      <div className="round-options">
        <p>{saved ? <><Icon name="check" size={19} className="round-saved"/>Saved on this device</> : 'Storage unavailable. Stay here to keep your progress.'}</p>
        <button className="run-primary" autoFocus aria-describedby="round-title" onKeyDown={e => {
          // Ignore a trailing space or a held key from the previous line.
          if (e.key === ' ' || e.repeat) e.preventDefault()
        }} onClick={start}>Start round {count + 1} <kbd>Enter</kbd></button>
        {saved && <button onClick={close}>Save &amp; leave</button>}
      </div>
    </div>
  </main>
}
