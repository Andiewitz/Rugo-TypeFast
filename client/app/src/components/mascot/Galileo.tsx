import type { DinoProps } from './Parts'
import type { RugoMood } from './expressions'

const sky = '#4bbaff'
const blue = '#1767c9'
const navy = '#202e55'
const orange = '#ff722e'

function Goggles() {
  return <g className="galileo-goggles">
    <path d="M38 33Q83 8 114 39" stroke={navy} strokeWidth="9" fill="none"/>
    <path d="M31 41Q26 17 47 15Q56 15 61 20Q73 11 93 19Q110 28 97 41Q75 43 62 29Q57 38 31 41" fill="#ff9d1a"/>
    <path d="M35 36Q31 17 52 20L56 24Q47 35 35 36M66 23C83 13 105 30 96 36Q77 36 66 23" fill={navy}/>
    <path d="M39 24L43 22L40 34L36 35ZM78 21L85 22L80 32L73 29ZM88 23L90 25L86 34L84 33Z" fill="#52b7fe"/>
    <path d="M59 24Q53 9 37 20M62 23Q82 8 100 28" stroke="#ffda4b" fill="none" strokeWidth="3.7" strokeLinecap="round"/>
  </g>
}

function GalileoHead({ mood }: { mood: RugoMood }) {
  const closed = mood === 'celebrate'
  const alert = mood === 'surprised' || mood === 'curious'
  const quiet = mood === 'thinking' || mood === 'encourage'
  const dx = mood === 'thinking' ? 7 : mood === 'curious' ? 3 : 0
  const dy = quiet ? -3 : 0
  return <g className="galileo-head">
    <path d="M72 25Q107-4 149 12Q122 13 111 24Q133 14 151 24Q115 26 108 48" fill={blue}/>
    <path d="M88 22Q103 8 130 9Q109 15 101 25" fill="#3695ed"/>
    <path d="M30 51C31 15 96 9 109 39L134 35L119 48L132 49L112 63L121 64Q93 92 51 81Z" fill={blue}/>
    <path d="M29 54Q28 19 69 21Q99 20 108 37L132 32L115 47L130 45L109 60L117 61Q93 81 44 75Z" fill={sky}/>
    <path d="M27 60Q33 36 46 40L54 53Q66 31 99 45L87 55Q107 51 106 56Q86 62 84 77L44 77" fill="#e1fcff"/>
    {closed || mood === 'proud' ? <path d="M32 56Q38 47 45 55M63 54Q75 42 86 50" stroke={navy} fill="none" strokeWidth="4.5" strokeLinecap="round"/> :
      <g className="galileo-eye">
        <path d="M31 57Q33 38 44 45Q51 52 46 64L35 64Z" fill="white"/>
        <ellipse cx={38+dx*.5} cy={55+dy} rx="5" ry="8" fill={navy}/>
        <path d={alert || quiet ? 'M58 55Q59 33 85 43Q96 55 77 65Q60 67 58 55' :
          'M58 50Q77 44 91 47Q86 67 66 65Q59 63 58 50'} fill="white"/>
        <ellipse cx={68+dx} cy={55+dy} rx={alert ? 5 : 7} ry={alert ? 6 : 9} fill={navy}/>
        <circle cx={70+dx} cy={53+dy} r="2.1" fill="white"/>
        <path d={alert || quiet ? 'M55 48Q72 28 89 43Q70 36 55 48M29 47Q38 33 48 47Q36 41 29 47' :
          'M52 50Q61 48 76 42L101 39Q86 48 59 54ZM29 43L44 46L49 52Q33 48 29 43'} fill={navy}/>
      </g>}
    <path d="M91 61l6-3m-5 8 10-4" stroke="#ff8c77" strokeWidth="3" strokeLinecap="round"/>
    <path d="M11 70Q33 52 53 57Q63 62 79 63Q56 95 27 76Z" fill="#ed8620"/>
    {mood === 'surprised' ? <ellipse cx="43" cy="72" rx="6" ry="8" fill={navy}/> :
      !quiet && <path d="M28 71Q46 88 72 65Q55 69 28 71" fill="#75263a"/>}
    <path d="M8 69C21 63 33 50 49 55Q65 64 82 60C71 69 38 77 8 69" fill="#ffd446"/>
    <path d="M32 63l5-1" stroke="#c46615" strokeWidth="3" strokeLinecap="round"/>
    <Goggles/>
  </g>
}

function Trainer() {
  return <g>
    <path d="M-34 1Q-27-4-10-11L11-10L15 6Q-22 15-37 8" fill="#e54224"/>
    <path d="M-35 1Q-30-7-18-6L-11-13Q-3-6 10-13L14 3Q-21 11-35 6" fill={orange}/>
    <path d="M-36 3Q-19 7 15 0L16 7Q-17 16-38 9Z" fill="#fff9dc"/>
    <path d="M-19-6l5 3m2-7 5 4" stroke="white" strokeWidth="3.1" strokeLinecap="round"/>
    <path d="M-4-2L9-9L10-4L-4 0" fill="#ffdf57"/>
  </g>
}

function Stride() {
  return <>
    <g className="galileo-back-leg">
      <path d="M108 116L134 155L168 137" fill="none" stroke={blue} strokeWidth="14" strokeLinejoin="round"/>
      <path d="M149 147L168 136" stroke="#fff8da" strokeWidth="16"/>
      <path d="M153 135l8 14" stroke={orange} strokeWidth="4"/>
      <g transform="translate(174 134) rotate(-67)"><Trainer/></g>
    </g>
    <g className="galileo-front-leg">
      <path d="M103 121L60 139L49 181" fill="none" stroke={blue} strokeWidth="17" strokeLinejoin="round"/>
      <path d="M93 119L58 136L49 169" fill="none" stroke={sky} strokeWidth="13" strokeLinejoin="round"/>
      <path d="M55 157L48 180" stroke="#fffbe6" strokeWidth="19"/>
      <path d="M44 161l18 5" stroke={orange} strokeWidth="4"/>
      <g transform="translate(47 184) rotate(-6)"><Trainer/></g>
    </g>
  </>
}

export function Galileo({ mood, small }: DinoProps) {
  if (small) return <GalileoHead mood={mood}/>
  return <>
    <path d="M103 109Q152 120 196 83Q175 129 111 131Z" fill={blue}/>
    <path d="M103 109Q151 113 198 79Q171 119 114 126Z" fill={sky}/>
    <path d="M150 103l10-3-4 10m12-13 8-3-3 9" fill={blue}/>
    <Stride/>
    <path d="M82 111Q105 104 120 114L133 133L110 144L100 133L82 141L73 121Z" fill="#254484"/>
    <path d="M78 129L88 138M117 139L130 131" stroke="#fff1ca" strokeWidth="4"/>
    <g className="galileo-fist">
      <path d="M78 97Q51 138 28 111" stroke="#e24925" strokeWidth="16" fill="none" strokeLinecap="round"/>
      <path d="M23 116Q9 107 17 102Q11 94 21 94Q21 87 27 91L32 103L39 112Q34 121 23 116" fill={sky}/>
    </g>
    <path d="M81 109Q68 99 73 70L92 62Q82 87 104 95" fill={sky}/>
    <path d="M73 80Q75 98 87 103L90 108L70 102Z" fill="#c6fbff"/>
    <path d="M81 91Q109 79 126 116L80 128Q64 106 81 91" fill={orange}/>
    <path d="M78 96L91 125M74 112L87 109" stroke="#ffe3bd" strokeWidth="4"/>
    <path d="M78 122L124 111L129 119L80 132Z" fill="#f04d27"/>
    <g className="galileo-elbow">
      <path d="M104 95L132 86L149 99" fill="none" stroke="#f4582b" strokeWidth="17" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="M101 93L132 84L145 98" fill="none" stroke="#ffab41" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="M139 95Q150 88 161 94Q170 99 159 105L148 108Z" fill={sky} stroke={blue} strokeWidth="2.4"/>
      <path d="M142 96l5-5" stroke="#fff4bd" strokeWidth="4" strokeLinecap="round"/>
    </g>
    <path className="galileo-ribbon" d="M87 82Q116 60 158 63L139 70L151 73Q124 72 93 89" fill="#ffca30"/>
    <path d="M65 80L94 75L98 89L82 100L68 92Z" fill="#ffb724"/>
    <path d="M67 81L97 75L96 84L73 91Z" fill="#ffe64c"/>
    <GalileoHead mood={mood}/>
  </>
}
