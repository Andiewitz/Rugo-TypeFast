import { memo } from 'react'
import { Body } from './mascot/Body'
import { Head } from './mascot/Head'
import { Dai } from './mascot/Dai'
import { Sauria } from './mascot/Sauria'
import { Pachi } from './mascot/Pachi'
import { Galileo } from './mascot/Galileo'
import type { DinoProps } from './mascot/Parts'
import './Mascot.css'

function Rugo({ small, mood }: DinoProps) {
  return <>{!small && <Body mood={mood}/>}<Head mood={mood}/></>
}

const cast = { Rugo, Sauria, Dai, Pachi, Galileo }
export type Character = keyof typeof cast

// Frame the actual head of each drawing, including the flower, dome and crest.
const portraits: Record<Character, string> = {
  Rugo: '24 0 152 142',
  Sauria: '24 0 152 142',
  Dai: '21 -16 170 143',
  Pachi: '10 25 168 143',
  Galileo: '2 -19 152 126',
}

type MascotProps = Partial<DinoProps> & { character?: Character; motion?: 'idle' | 'walk' }

// Keep the SVG tree stable while the lesson timer and typing stats update.
export const Mascot = memo(function Mascot({ character = 'Rugo', small = false, mood = 'idle', motion = 'idle' }: MascotProps) {
  const Dinosaur = cast[character]
  return <svg data-character={character} className={`mascot ${small ? 'mascot-small' : 'mascot-character'} mood-${mood} motion-${motion}`} viewBox={small ? portraits[character] : '0 0 200 200'} aria-hidden="true">
    <Dinosaur small={small} mood={mood}/>
  </svg>
})
