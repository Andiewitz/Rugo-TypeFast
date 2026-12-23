import { Body } from './mascot/Body'
import { Head } from './mascot/Head'
import type { RugoMood } from './mascot/expressions'
import './Mascot.css'

type RugoMotion = 'idle' | 'walk'

export function Mascot({ small = false, mood = 'idle', motion = 'idle' }: { small?: boolean; mood?: RugoMood; motion?: RugoMotion }) {
  return <svg className={`mascot ${small ? 'mascot-small' : 'mascot-character'} mood-${mood} motion-${motion}`} viewBox={small ? '60 2 174 135' : '0 0 236 214'} aria-hidden="true">
    {!small && <Body mood={mood} />}
    <Head mood={mood} />
  </svg>
}
