import type { DinoProps } from './Parts'
import type { RugoMood } from './expressions'

const mint = '#41d0ac'
const teal = '#009983'
const ink = '#143c45'

function Daisy() {
  return <g fill="#fffef6">
    {[0, 60, 120, 180, 240, 300].map(angle =>
      <ellipse key={angle} cy="-10" rx="6.7" ry="10.4" transform={`rotate(${angle})`}/>)}
    <circle r="8" fill="#f09420"/><circle cy="-2" r="6" fill="#ffdd55"/>
  </g>
}

// Long curved claws grow from a single palm. The other hand rests on the bib.
function Claws() {
  return <g fill="#fff4d7" stroke="#008479" strokeWidth="1.8" strokeLinejoin="round">
    <path d="M-7 3Q-6-13 8-18Q2-10 3 2"/>
    <path d="M1 3Q4-17 19-17Q10-10 11 6"/>
    <path d="M10 6Q15-10 27-9Q19-3 18 10"/>
  </g>
}

function DaiEyes({ mood }: { mood: RugoMood }) {
  const surprise = mood === 'surprised'
  const thinking = mood === 'thinking'
  const shy = mood === 'happy' || mood === 'proud' || mood === 'celebrate'
  const gaze = thinking ? -3 : mood === 'encourage' ? 0 : 3
  return <>
    <path d={surprise ? 'M78 37Q84 29 94 31M135 26Q143 23 149 28' :
      'M79 42Q89 34 96 37M134 31Q140 27 147 31'}
      fill="none" stroke="#087c70" strokeWidth="3.6" strokeLinecap="round"/>
    {shy ? <g stroke={ink} strokeWidth="4.4" strokeLinecap="round" fill="none">
      <path d="M79 64Q92 50 104 62M134 54Q142 43 151 51"/>
      <path d="M81 61l-6-3m75-8 4-4" strokeWidth="3"/>
    </g> : <>
      <g className="dai-eye">
        <ellipse cx="93" cy="59" rx="14" ry="15" fill="#fff"/>
        <ellipse cx={93+gaze} cy={thinking ? 54 : 59} rx={surprise ? 5 : 8} ry={surprise ? 7 : 10} fill={ink}/>
        <circle cx={96+gaze} cy={thinking ? 51 : 55} r="2.6" fill="white"/>
        <path d="M81 51l-6-2m9-2-4-4" stroke={ink} strokeWidth="3" strokeLinecap="round"/>
      </g>
      <g className="dai-eye">
        <ellipse cx="142" cy="50" rx="11" ry="13" fill="#fff"/>
        <ellipse cx={141+gaze} cy={thinking ? 46 : 50} rx={surprise ? 4 : 7} ry="9" fill={ink}/>
        <circle cx={144+gaze} cy={thinking ? 43 : 47} r="2.1" fill="white"/>
      </g>
    </>}
  </>
}

function DaiHead({ mood }: { mood: RugoMood }) {
  const open = mood === 'celebrate' || mood === 'surprised' || mood === 'happy'
  return <g className="dai-head">
    <path d="M57 61C54 18 118-4 149 25Q168 39 159 69Q149 105 98 105Q64 104 46 79L57 80L42 67Z" fill={teal}/>
    <path d="M57 59C54 16 118-5 149 23Q169 40 158 67Q147 99 99 99Q64 100 44 75L58 76L42 63Z" fill={mint}/>
    <path d="M80 25Q91 6 70 3Q94 1 99 12Q110 3 121 6L111 18" fill={mint}/>
    <path d="M71 72C69 36 99 29 117 50Q137 23 153 44L156 66L126 96Q89 105 71 72" fill="#ceffdb"/>
    <DaiEyes mood={mood}/>
    <ellipse cx="76" cy="77" rx="14" ry="7.5" fill="#ff9297" transform="rotate(10 76 77)"/>
    <path d="M70 77l3-4m4 5 3-4" stroke="#ffd3bc" strokeWidth="3" strokeLinecap="round"/>
    <g transform="rotate(-8 137 72)">
      {open && <path d="M95 73Q112 113 156 95Q177 87 180 69" fill="#e48821"/>}
      {open && <path d="M98 72Q116 106 151 92Q166 87 176 72" fill="#673139"/>}
      {open && <path d="M113 89Q127 81 143 94Q124 99 113 89" fill="#ff7082"/>}
      <path d="M93 74Q103 79 116 68C131 48 150 57 156 66Q178 58 184 68Q193 83 145 86Q104 87 93 74" fill="#ed9022"/>
      <path d="M93 73Q105 76 116 66C129 47 150 55 156 64Q178 56 184 66Q191 79 143 80Q106 82 93 73" fill="#ffda56"/>
      <path d="M128 65l4-1m12-2 3 1" stroke="#b96020" strokeWidth="3.6" strokeLinecap="round"/>
    </g>
    <g transform="translate(59 34) rotate(-20)">
      <g className="dai-flower">
        <path d="M-3 4Q-18-24-30-15Q-27 1-3 4M0 0Q-18-18-7-31Q8-20 0 0" fill="#078e72"/>
        <Daisy/>
      </g>
    </g>
  </g>
}

export function Dai({ mood, small }: DinoProps) {
  if (small) return <DaiHead mood={mood}/>
  const raised = mood === 'happy' || mood === 'curious' || mood === 'celebrate'
  return <>
    <path d="M55 126Q19 130 4 110Q2 160 52 171" fill={teal}/>
    <path d="M50 127L30 119L29 125L4 107Q12 151 55 154" fill={mint}/>
    <path d="M23 122L17 118L23 132M35 124L29 126L33 139" fill={teal}/>
    <g transform={raised ? 'translate(162 118)' : 'translate(168 140) rotate(65)'}>
      <g className="dai-palm">
        <path d="M-41 6Q-26 17-8 0Q17-11 19 12Q4 46-41 37" fill={teal}/>
        <Claws/>
        <path d="M-31 12Q-14 14-8-1Q1-5 3 3Q10-2 13 7Q23 3 17 14Q8 30-31 32" fill={mint}/>
      </g>
    </g>
    <path d="M24 146Q17 116 35 93L30 88L45 86L43 77Q62 64 97 67Q145 82 151 137Z" fill={teal}/>
    <path d="M30 144Q22 91 64 80Q135 62 153 137" fill="#ffde6a"/>
    <path d="M30 131Q10 171 60 186Q103 198 147 178Q163 162 149 122Q105 143 30 131" fill="#da494f"/>
    <path d="M32 133Q16 169 75 181Q165 192 148 120L137 120L136 94L124 96L126 122L92 124L82 92L67 93L77 129Z" fill="#ff7768"/>
    <circle cx="85" cy="126" r="5" fill="#ffe686"/><circle cx="133" cy="122" r="5" fill="#ffe686"/>
    <path d="M95 140L138 136Q145 164 118 164T95 140" fill="#eb5450"/>
    <g transform="translate(118 150) scale(.54)"><Daisy/></g>
    <path d="M28 120Q12 154 59 165Q85 169 84 143L54 135L61 115Z" fill={teal}/>
    <path d="M32 117Q19 156 66 158L75 136L51 128L57 116" fill={mint}/>
    <path d="M27 116Q31 89 60 98Q68 101 66 111L50 131Z" fill="#ffbc42"/>
    <g transform="translate(75 142) rotate(72)"><Claws/></g>
    <path d="M54 139Q61 130 73 134L70 142Q80 142 72 151Q74 162 61 157" fill={mint}/>
    {[54,129].map(x => <g key={x} transform={`translate(${x} 0)`}>
      <path d="M-17 187Q-16 166 0 171Q23 174 24 190Q18 201-12 196Z" fill={teal}/>
      <ellipse cx="2" cy="182" rx="20" ry="12" fill={mint}/>
      <path d="M-4 194l4-7 4 8m4-1 2-7 6 6m1-3 1-6 6 6" fill="#fff4d7"/>
    </g>)}
    <DaiHead mood={mood}/>
  </>
}
