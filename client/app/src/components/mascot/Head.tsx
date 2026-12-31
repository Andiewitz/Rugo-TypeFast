import type { RugoMood } from './expressions'

export function Eye({ x, mood, turned = false }: { x: number; mood: RugoMood; turned?: boolean }) {
  const look = turned ? 5 : mood === 'curious' ? 5 : mood === 'thinking' ? -3 : x < 100 ? 2 : -2
  if (mood === 'celebrate' || mood === 'proud') {
    return <>
      {mood === 'celebrate' && <g className="rugo-cheer-look"><Eye x={x} mood="happy"/></g>}
      <path className="rugo-cheer-squint" d={`M${x-11} 79 q11 -18 22 0`} fill="none" stroke="#302039" strokeWidth="6" strokeLinecap="round"/>
    </>
  }
  return <g className="rugo-eye">
    <ellipse cx={x} cy="74" rx="17" ry="21" fill="white"/>
    <g transform={`translate(${x+look} ${turned ? 69 : mood === 'thinking' ? 70 : 75})`}>
      <ellipse rx="11.4" ry={mood === 'surprised' ? 12 : 16} fill="#241c39"/>
      <path d="M-8 7Q0 11 8 7Q0 19-8 7" fill="#685399"/>
      <circle cx="3" cy="-7" r="4.4" fill="white"/>
      <circle cx="-4" cy="3" r="2" fill="white"/>
    </g>
  </g>
}

export function Smile({ mood, teeth = true }: { mood: RugoMood; teeth?: boolean }) {
  if (mood === 'surprised') return <ellipse cx="100" cy="113" rx="7" ry="8" fill="#552037"/>
  if (['thinking', 'encourage', 'curious'].includes(mood)) {
    return <path d={mood === 'thinking' ? 'M89 114Q96 108 105 112' : 'M84 109Q100 122 117 108'} stroke="#582138" strokeWidth="4" strokeLinecap="round" fill="none"/>
  }
  return <g className="rugo-smile">
    <path d="M76 105Q100 111 124 105Q118 126 100 126T76 105" fill="#512136"/>
    <path d="M86 120Q100 111 114 120Q101 131 86 120Z" fill="#ff6371"/>
    {teeth && <path d="M80 106L85 114L90 107M111 107L116 114L120 106" fill="white"/>}
  </g>
}

function Grin() {
  return <g className="rugo-smile">
    <path d="M75 103Q90 113 126 103Q125 122 108 125Q85 128 75 103" fill="#512136"/>
    <path d="M92 121Q100 111 117 120Q106 130 92 121" fill="#ff6371"/>
    <path d="M80 106L87 115L91 108M114 106L120 113L123 104" fill="white"/>
    <path d="M71 106Q72 101 79 101" stroke="#ad371d" strokeWidth="3" strokeLinecap="round" fill="none"/>
  </g>
}

export function Head({ mood }: { mood: RugoMood }) {
  const turned = mood === 'happy' || mood === 'curious'
  const grin = mood === 'happy'
  return <g className="rugo-head">
    <path d="M100 22C60 22 38 43 36 77C10 116 51 138 100 138S190 116 164 77C162 43 140 22 100 22" fill="#e95020"/>
    <path d="M100 21C60 21 38 43 36 76C13 109 49 131 100 131S187 109 164 76C162 43 140 21 100 21" fill="#ff7b28"/>
    <path d="M80 30Q83 10 112 4Q105 11 105 18Q113 11 127 14L116 30" fill="#ff7b28"/>
    <path d="M87 26Q91 15 104 11Q98 16 97 23" fill="#ffaf46"/>
    {/* Low brow scales and paired rows of pits along the snout. */}
    {[false, true].map(mirror => <g key={String(mirror)} transform={mirror ? 'translate(200 0) scale(-1 1)' : undefined}>
      <path d="M37 68Q38 58 42 54L51 62ZM36 79L37 71L46 75Z" fill="#e45920"/>
      <path d="M54 43L57 41M65 37L68 36M76 35H78" stroke="#ffb548" strokeWidth="5" strokeLinecap="round"/>
    </g>)}
    <g transform={turned ? 'translate(2 6) rotate(-5 100 84)' : undefined}>
      <path d={turned ? 'M58 43Q69 31 82 37M131 43Q145 40 153 52' : 'M51 53Q57 43 69 43M131 43Q141 43 148 53'} stroke="#ad371d" strokeWidth="5" fill="none" strokeLinecap="round"/>
      <Eye x={turned ? 79 : 70} mood={mood} turned={turned}/>
      <g transform={turned ? 'translate(25 6) scale(.85 .89)' : undefined}>
        <Eye x={130} mood={mood} turned={turned}/>
      </g>
      <g fill="#ff503f">
        <ellipse cx={turned ? 55 : 48} cy="96" rx="12" ry="7"/><ellipse cx="152" cy="96" rx={turned ? 8 : 12} ry="7"/>
      </g>
      <g transform={turned ? 'translate(15 -3)' : undefined}>
        <path d="M100 85C63 85 49 101 60 117C74 138 126 138 140 117C151 101 137 85 100 85" fill="#ffda96"/>
        <g fill="#e79542">
          <circle cx="71" cy="100" r="1.8"/><circle cx="77" cy="96" r="2"/><circle cx="83" cy="93" r="1.6"/>
          <circle cx="129" cy="100" r="1.8"/><circle cx="123" cy="96" r="2"/><circle cx="117" cy="93" r="1.6"/>
        </g>
        <g fill="#ab4b28"><circle cx="91" cy="97" r="2.8"/><circle cx="109" cy="97" r="2.8"/></g>
        {grin ? <Grin/> : <Smile mood={mood}/>}
      </g>
    </g>
  </g>
}
