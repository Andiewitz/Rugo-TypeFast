import { useId } from 'react'
import './Meadow.css'

/** The horizon stays below the copy, even on a narrow screen. */
export function Meadow() {
  const id = useId()
  return <svg className="meadow" viewBox="0 0 1440 390" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <g id={id}>
        <rect x="-5" y="-20" width="10" height="22" rx="5" fill="#9987ed"/>
        <path d="M-14 -14Q-38 -14 -31 -32L-19 -56Q-30 -55 -25 -68L-8 -105Q0 -119 8 -105L25 -68Q30 -55 19 -56L31 -32Q38 -14 14 -14Z" fill="#b6a7f8"/>
        <path d="M0 -110Q3 -110 8 -105L25 -68Q30 -55 19 -56L31 -32Q38 -14 14 -14H0" fill="#a996f3"/>
      </g>
    </defs>
    <path fill="#eee9ff" d="M0 61C241 69 373 352 802 311S1270 83 1440 36V390H0Z"/>
    <path fill="#e2dcff" d="M0 197Q143 69 391 234T925 313Q1170 270 1255 194T1440 119V390H0Z"/>
    <g>
      {[[32,210,1.5],[112,218,1],[230,287,.8],[271,305,.56],[1156,320,.9],[1210,297,.65],[1326,236,1.4],[1394,222,.85]].map(([x,y,s]) =>
        <use key={x} href={'#'+id} transform={`translate(${x} ${y}) scale(${s})`}/>)}
    </g>
    <path fill="#d2c7ff" d="M0 172C218 185 394 385 717 381S1217 213 1440 178V390H0Z"/>
    <path fill="#c2b4fb" d="M0 307Q28 242 79 269Q120 209 176 283Q222 257 259 314Q312 314 350 390H0ZM1440 260Q1370 195 1316 278Q1260 254 1240 307Q1155 258 1100 390H1440Z"/>
    <path stroke="#ece6ff" strokeWidth="7" strokeLinecap="round" fill="none" d="M52 316l-6-12m18 12 6-12M207 359l-6-12m18 12 6-12M1304 349l-6-12m18 12 6-12M1399 289l-6-12m18 12 6-12"/>
  </svg>
}
