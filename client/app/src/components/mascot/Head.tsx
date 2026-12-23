import type { RugoMood } from './expressions'

function Eye({ x, mood }: { x: number; mood: RugoMood }) {
  const look = mood === 'curious' ? 5 : mood === 'thinking' ? -3 : x < 100 ? 2 : -2
  if (mood === 'celebrate' || mood === 'proud') {
    return <path d={`M${x-11} 79 q11 -18 22 0`} fill="none" stroke="#302039" strokeWidth="6" strokeLinecap="round"/>
  }
  return <g className="rugo-eye">
    <ellipse cx={x} cy="74" rx="17" ry="21" fill="white"/>
    <g transform={`translate(${x+look} ${mood === 'thinking' ? 70 : 75})`}>
      <ellipse rx="11.4" ry={mood === 'surprised' ? 12 : 16} fill="#241c39"/>
      <path d="M-8 7Q0 11 8 7Q0 19-8 7" fill="#685399"/>
      <circle cx="3" cy="-7" r="4.4" fill="white"/>
      <circle cx="-4" cy="3" r="2" fill="white"/>
    </g>
  </g>
}

function Smile({ mood }: { mood: RugoMood }) {
  if (mood === 'surprised') return <ellipse cx="100" cy="113" rx="7" ry="8" fill="#552037"/>
  if (['thinking', 'encourage', 'curious'].includes(mood)) {
    return <path d={mood === 'thinking' ? 'M89 114Q96 108 105 112' : 'M84 109Q100 122 117 108'} stroke="#582138" strokeWidth="4" strokeLinecap="round" fill="none"/>
  }
  return <g>
    <path d="M76 105Q100 111 124 105Q118 126 100 126T76 105" fill="#512136"/>
    <path d="M86 120Q100 111 114 120Q101 131 86 120Z" fill="#ff6371"/>
    <path d="M80 106L85 114L90 107M111 107L116 114L120 106" fill="white"/>
  </g>
}

export function Head({ mood }: { mood: RugoMood }) {
  return <g className="rugo-head">
    {/* Ears and swept horns sit behind the cheek silhouette. */}
    {[false,true].map(flip => <g key={String(flip)} transform={flip ? 'translate(200 0) scale(-1 1)' : undefined}>
      <path d="M49 63Q37 38 10 39Q14 68 40 73" fill="#ed511e"/>
      <path d="M41 64Q30 48 17 46Q23 62 41 64" fill="#ffac35"/>
      <path d="M51 50Q31 40 44 9Q53 27 74 29L63 48" fill="#ffb42a"/>
      <path d="M44 9Q45 28 58 34L70 29Q53 26 44 9" fill="#ffe38a"/>
    </g>)}
    <path d="M100 22C60 22 38 43 36 77C10 116 51 138 100 138S190 116 164 77C162 43 140 22 100 22" fill="#e95020"/>
    <path d="M100 21C60 21 38 43 36 76C13 109 49 131 100 131S187 109 164 76C162 43 140 21 100 21" fill="#ff7b28"/>
    <path d="M80 30Q83 10 112 4Q105 11 105 18Q113 11 127 14L116 30" fill="#ff7b28"/>
    <path d="M87 26Q91 15 104 11Q98 16 97 23" fill="#ffaf46"/>
    <path d="M51 53Q57 43 69 43M131 43Q141 43 148 53" stroke="#ad371d" strokeWidth="5" fill="none" strokeLinecap="round"/>
    <Eye x={70} mood={mood}/><Eye x={130} mood={mood}/>
    <g fill="#ff503f">
      <ellipse cx="48" cy="96" rx="12" ry="7"/><ellipse cx="152" cy="96" rx="12" ry="7"/>
    </g>
    <path d="M100 86C63 86 53 103 62 117C76 138 124 138 138 117C147 103 137 86 100 86" fill="#ffda96"/>
    <g fill="#ab4b28"><circle cx="91" cy="97" r="2.8"/><circle cx="109" cy="97" r="2.8"/></g>
    <Smile mood={mood}/>
  </g>
}
