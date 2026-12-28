import { Icon } from './Icon'
import { lessons } from '../curriculum'

type NodeProps = {
  guest: boolean
  index: number
  stars: number
  available: boolean
  done: boolean
  resume?: number
  current: boolean
  justCleared: boolean
  start: (index: number) => void
}

export function LevelNode({ guest, index, stars, available, done, current, resume, justCleared, start }: NodeProps) {
  const lesson = lessons[index]
  const label = resume ? `Resume round ${resume} of` : done ? 'Replay' : available ? 'Start' : 'Locked'
  const number = lesson.levelIndex + 1
  return <button className={`trail-stop ${done ? 'cleared' : current ? 'next-stop' : ''}`}
    type="button" disabled={!available} aria-current={current ? 'step' : undefined}
    aria-label={`${label} level ${number}: ${lesson.name}${guest && available ? ", sign up required" : ""}${stars ? ', '+stars+' stars' : ''}`}
    onClick={() => start(index)}>
    <span className="trail-disc" aria-hidden="true">
      {done ? <Icon name="check" size={34}/> : current ? <Icon name="keyboard" size={36}/> :
        number === 5 ? <Icon name="trophy" size={30}/> : number}
    </span>
    <span className="trail-label">
      <small>{!available && <Icon name="lock" size={14}/>}Level {number}{justCleared && ' · Cleared!'}</small>
      <strong>{lesson.name}</strong>
      {stars > 0 && <span className="trail-stars">{'★'.repeat(stars)}{'☆'.repeat(3-stars)}</span>}
      {(current || resume) && <span className="trail-play">{resume ? `Resume round ${resume}` : guest ? 'Sign up to start' : 'Start lesson'} →</span>}
    </span>
  </button>
}
