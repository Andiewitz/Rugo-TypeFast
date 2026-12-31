import { Coach } from './coach/Coach'
import type { RugoMood } from './mascot/expressions'
import './LeagueScene.css'

export function LeagueScene({ mood }: { mood: RugoMood }) {
  return <div className="race-scene" aria-hidden="true">
    <svg viewBox="0 0 240 190" className="race-backdrop" fill="none">
      <circle cx="132" cy="112" r="90" fill="#fff" opacity=".09"/>
      <circle cx="132" cy="112" r="70" fill="#fff" opacity=".1"/>
      <path d="M0 196Q60 135 139 150T260 124V205H0" fill="#4d30d2"/>
      <path d="M32 198Q108 130 212 166L260 182V206H32" fill="#372097"/>
      <ellipse cx="126" cy="168" rx="58" ry="7" fill="#241473" opacity=".6"/>
      <g className="race-sparks" fill="#ffe373">
        <path d="M43 54Q44 66 54 67Q44 69 43 81Q41 69 31 67Q41 66 43 54M190 19Q191 29 200 30Q191 31 190 41Q188 31 181 30Q188 29 190 19"/>
        <circle cx="209" cy="106" r="4"/>
        <circle cx="64" cy="108" r="3"/>
      </g>
      <path d="m77 24 3 6m-50 83-6 5m192-51 8-5" stroke="#c6bcff" strokeWidth="5" strokeLinecap="round"/>
    </svg>
    <Coach mood={mood}/>
  </div>
}
