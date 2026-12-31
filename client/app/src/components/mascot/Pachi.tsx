import type { DinoProps } from './Parts'
import type { RugoMood } from './expressions'

const lime = '#a9de50'
const grass = '#60af39'
const ink = '#263655'

function Dome() {
  return <>
    <path d="M28 112C19 9 153 5 157 101Z" fill="#2086a8"/>
    <path d="M32 104C27 15 143 13 151 97Z" fill="#45ced5"/>
    <path d="M53 68Q65 50 90 49" stroke="#bffff2" fill="none" strokeWidth="8" strokeLinecap="round"/>
    <circle cx="104" cy="50" r="3.6" fill="#bffff2"/>
    <path d="M36 111Q73 72 154 86L156 126Z" fill={lime}/>
    <path d="M52 96Q24 109 14 95L35 82L24 75Q30 66 56 81" fill="#ffca60"/>
    {[[33,96,12],[48,86,12],[67,80,11],[88,76,10],[110,75,10],[132,78,10],[150,85,9]].map(([x,y,r]) =>
      <g key={x}>
        <circle cx={x} cy={y+3} r={r} fill="#ffbb50"/>
        <circle cx={x} cy={y} r={r} fill="#ffe285"/>
        <ellipse cx={x-3} cy={y-4} rx="4" ry="2.7" fill="#fff7ce"/>
      </g>)}
  </>
}

// Pachi looks over the page through two off-centre, square lenses.
function Glasses({ mood }: { mood: RugoMood }) {
  const thinking = mood === 'thinking'
  const surprise = mood === 'surprised'
  const pleased = mood === 'celebrate' || mood === 'proud'
  const dx = thinking ? -6 : mood === 'happy' || mood === 'curious' ? 7 : 0
  const y = thinking || mood === 'curious' ? 104 : 111
  return <g className="pachi-specs">
    <path d="M24 105L60 111" stroke={ink} strokeWidth="8" fill="none"/>
    <path d="M105 110Q112 101 122 107" stroke={ink} strokeWidth="6" fill="none"/>
    {[[82,2,57],[145,-3,49]].map(([x,dy,w]) =>
      <g key={x} transform={`translate(${x} ${dy})`}>
        <rect x={-w/2} y="89" width={w} height="42" rx="14" fill={ink}/>
        <rect x={6-w/2} y="95" width={w-12} height="30" rx="9" fill="#f3ffed"/>
        <path d={`M${7-w/2} 102q1-6 11-6l-9 17Z`} fill="white"/>
        {pleased ? <path d="M-7 113Q0 102 7 113" stroke={ink} strokeWidth="4" strokeLinecap="round" fill="none"/> :
          <g className="pachi-eye">
            <ellipse cx={dx} cy={y} rx={surprise ? 3 : 5} ry={surprise ? 4 : 7} fill={ink}/>
            <circle cx={dx+1.5} cy={y-2.5} r="1.5" fill="white"/>
          </g>}
      </g>)}
    <path d="M61 99q2-5 11-5m59 0 8-2" stroke="#617696" fill="none" strokeWidth="3" strokeLinecap="round"/>
  </g>
}

function PachiHead({ mood }: { mood: RugoMood }) {
  const grin = mood === 'happy' || mood === 'celebrate'
  return <g className="pachi-head">
    <path d="M31 90Q8 142 57 157Q112 174 152 150Q180 137 155 96L101 74" fill={grass}/>
    <path d="M30 90Q12 138 57 152Q119 168 153 143Q174 128 152 93L107 76" fill={lime}/>
    <Dome/>
    <path d="M28 119L44 123L29 128M32 132L46 133L37 140" fill={grass}/>
    <path d="M78 144Q78 122 110 119Q155 114 151 139Q145 155 108 156Q87 156 78 144" fill="#fff1b7"/>
    <Glasses mood={mood}/>
    <path d="M110 129l1-2m7 0 1 1" fill="none" stroke="#7b8332" strokeWidth="3.5" strokeLinecap="round"/>
    {mood === 'surprised' ? <circle cx="115" cy="140" r="6" fill={ink}/> : grin ?
      <g>
        <path d="M94 137Q117 140 138 132Q127 153 110 149Q101 149 94 137" fill="#51303d"/>
        <path d="M106 147Q114 140 125 145Q116 151 106 147" fill="#fb7676"/>
        <path d="M116 137l10-2 1 5-9 2Z" fill="#fff"/>
      </g> :
      <path d={mood === 'thinking' ? 'M102 141l16-2' : 'M104 140Q120 145 134 134'} fill="none" stroke={ink} strokeWidth="3.6" strokeLinecap="round"/>}
    <path d="M57 139l2-3m6 4 2-3m6 3 2-3" stroke="#ec9955" strokeWidth="3" strokeLinecap="round"/>
  </g>
}

export function Pachi({ mood, small }: DinoProps) {
  if (small) return <PachiHead mood={mood}/>
  const adjust = mood === 'thinking' || mood === 'happy' || mood === 'curious'
  return <>
    <path d="M66 152Q27 175 9 140Q-2 184 72 188" fill={grass}/>
    <path d="M68 147Q33 172 9 140Q13 175 68 181Z" fill={lime}/>
    <path d="M28 155l7 2-2 10m10-9 9-1-4 9" fill={grass}/>
    <path d="M51 148Q35 195 100 195Q169 195 146 145" fill="#2459ae"/>
    <path d="M50 152Q102 169 149 151L152 167Q99 186 46 165Z" fill="#ffca42"/>
    <path d="M80 152L94 169L106 158L119 167L128 149" fill="white"/>
    <circle cx="106" cy="172" r="2.4" fill="#1c467c"/>
    <PachiHead mood={mood}/>
    <g className="pachi-hand">
      {adjust || mood === 'celebrate' ? <>
        <path d="M66 162Q35 174 29 133Q24 121 36 118Q52 103 51 121Q67 112 59 130L68 148" fill={grass}/>
        <path d="M57 152Q36 157 32 131Q26 124 39 117Q52 105 49 126Q61 112 57 129Q55 139 66 145" fill={lime}/>
        <path d="M57 143L72 157Q52 173 39 158Z" fill="#2f76dc"/>
      </> : <path d="M55 151Q26 148 34 170Q51 183 63 163" fill={grass}/>}
    </g>
    <g transform={mood === 'celebrate' ? 'rotate(-82 150 149)' : undefined}>
      <path d="M144 144Q181 143 176 165Q165 180 150 165" fill={grass}/>
      <path d="M155 150Q175 147 177 160Q170 172 152 161" fill={lime}/>
      <path d="M147 141L162 146L152 166L139 160" fill="#3072cf"/>
    </g>
    {[64,140].map((x,i)=><g key={x} transform={`translate(${x} 181) rotate(${i ? 22 : -22})`}>
      <ellipse cy="3" rx="21" ry="14" fill={grass}/>
      <ellipse rx="21" ry="14" fill={lime}/>
      <ellipse cy="2" rx="11" ry="7.5" fill="#e8f58d"/>
      <path d="M-18-6Q-17-16-9-11M-5-13Q0-22 5-13M9-11Q17-16 18-6" fill="#fff7cd"/>
    </g>)}
  </>
}
