import { useLayoutEffect } from 'react'
import { AnimatedNumber } from '../../motion/AnimatedNumber'
import { Icon } from '../Icon'
import { Meadow } from '../Meadow'
import { RugoJump } from '../RugoJump'
import { SoundToggle } from '../SoundToggle'
import { ROUNDS_PER_LEVEL } from './rounds'
import { LessonText } from './LessonText'
import type { LessonResultData } from './useTypingLesson'
import './RoundReady.css'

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
  const title = count === 5 ? 'Halfway there!' : count === 9 ? 'One last round!' :
    last.accuracy === 100 ? 'Perfect round!' : 'Round cleared!'
  useLayoutEffect(() => { window.scrollTo(0, 0) }, [])
  return <main className="round-break">
    <Meadow/>
    <header className="round-status">
      <div>
        <div className="round-label">
          <strong>{name}</strong>
          <span>{count} of {ROUNDS_PER_LEVEL} rounds complete</span>
        </div>
        <div className="round-track" aria-hidden="true">
          {Array.from({length: ROUNDS_PER_LEVEL}, (_, i) => <i key={i}
            className={i < count ? 'passed' : ''} data-latest={i === count - 1 || undefined}/>)}
        </div>
      </div>
      <SoundToggle compact/>
    </header>
    <section className="round-summary">
      <RugoJump/>
      <h1 id="round-title">{title}</h1>
      <div className="round-medals">
        <span><Icon name="bolt" size={19}/><AnimatedNumber value={last.wpm}/> WPM</span>
        <span><Icon name="target" size={19}/><AnimatedNumber value={last.accuracy}/>% accuracy</span>
        <span>{last.seconds < 1 ? '<1' : Math.round(last.seconds)}s</span>
      </div>
      <div className="round-preview-card">
        <h2>Up next · Round {count + 1} of {ROUNDS_PER_LEVEL}</h2>
        <LessonText text={preview} input=""/>
        <span className="screen-reader-only">{preview}</span>
      </div>
      <div className="round-options">
        <button className="run-primary" data-own-sound autoFocus aria-describedby="round-title" onKeyDown={e => {
          // Ignore a trailing space or a held key from the previous line.
          if (e.key === ' ' || e.repeat) e.preventDefault()
        }} onClick={start}>Start round {count + 1} <kbd>Enter</kbd></button>
        {saved && <button onClick={close}>Save &amp; leave</button>}
      </div>
      <p className="round-save-status">{saved ? <><Icon name="check" size={19} className="round-saved"/>Saved on this device</> : 'Storage unavailable. Stay here to keep your progress.'}</p>
    </section>
  </main>
}
