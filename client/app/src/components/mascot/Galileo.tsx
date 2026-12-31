import type { DinoProps } from './Parts'
import { Arms, Eyes, Feet, Pair } from './Parts'

const sky = '#4bb8ff'
const blue = '#2370db'

function Goggles() {
  return <g className="galileo-goggles">
    <path d="M46 50Q100 13 154 50" stroke="#263965" strokeWidth="12" fill="none"/>
    <Pair>
      <g transform="translate(77 38) rotate(-12)">
        <rect x="-22" y="-16" width="44" height="33" rx="15" fill="#f26b13"/>
        <rect x="-22" y="-19" width="44" height="33" rx="15" fill="#ffbf31"/>
        <rect x="-17" y="-14" width="34" height="23" rx="10" fill="#263965"/>
        <path d="M-16-5Q-14-14-6-13L2-13L-11 4ZM-5 6L8-12L13-10L2 7" fill="#4b8ed6"/>
        <path d="M-12-6Q-10-10-5-10" stroke="#fff" strokeWidth="3" strokeLinecap="round" fill="none"/>
      </g>
    </Pair>
  </g>
}

export function Galileo({ mood, small }: DinoProps) {
  const closed = mood === 'surprised' || mood === 'thinking' || mood === 'encourage' || mood === 'curious'
  return <>
    {!small && <>
      <g className="rugo-tail">
        <path d="M117 157Q159 172 198 130Q190 161 164 171L177 171Q160 184 120 181" fill={blue}/>
        <path d="M121 153Q159 170 197 130Q189 152 163 165L177 162Q160 176 123 176" fill={sky}/>
        <path d="M147 159L154 166L156 158M161 157L169 160L170 153" fill={blue}/>
      </g>
      <path d="M76 164L70 184M124 164L130 184" stroke="#ffb327" strokeWidth="15" strokeLinecap="round"/>
      <path d="M74 169L71 181M126 169L129 181" stroke="#fff5dd" strokeWidth="16"/>
      <Arms mood={mood} skin={sky} shade={blue} cuff="#ef4d25"/>
      <path d="M77 104L73 148Q100 171 127 148L123 104" fill={sky}/>
      <path d="M86 114L85 146H115L114 114" fill="#ddfaff"/>
      <path d="M71 131Q50 155 64 172Q100 188 136 172Q150 155 129 131" fill="#244697"/>
      <path d="M68 135Q54 152 61 165Q100 180 139 165Q146 152 132 135L100 145Z" fill="#ff6836"/>
      <path d="M66 155L79 160M134 155L121 160M100 142V173" fill="none" stroke="#ffdc87" strokeWidth="4" strokeLinecap="round"/>
      <Feet skin="#ff7440" shade="#c83e22" shoes/>
      <path className="rugo-scarf" d="M81 127Q34 114 5 139L30 140L23 152Q49 151 81 127" fill="#ffb122"/>
      <path d="M65 119Q100 131 135 119L132 137L99 151L68 136" fill="#f69a18"/>
      <path d="M65 119Q100 129 135 119L132 132L97 143L68 132" fill="#ffdc4b"/>
    </>}
    <g className="rugo-head">
      <path d="M100 19Q49 18 42 68L25 70L38 81L24 84Q37 126 100 126T176 84L162 81L175 70L158 68Q151 18 100 19" fill={blue}/>
      <path d="M100 16Q49 16 42 65L25 68L39 78L24 81Q39 119 100 119T176 81L161 78L175 68L158 65Q151 16 100 16" fill={sky}/>
      <path d="M121 31Q96-5 58 7L77 20Q52 9 39 24Q60 23 70 43" fill={blue}/>
      <path d="M115 26Q99 3 73 10Q88 12 92 24" fill={sky}/>
      <path d="M100 83Q68 62 43 88Q48 117 100 118T157 88Q132 62 100 83" fill="#dffaff"/>
      <Eyes mood={mood} spread={28} y={74}/>
      <Pair><ellipse cx="52" cy="92" rx="10" ry="5.5" fill="#ff9a8b"/></Pair>
      <path d="M67 96Q74 119 100 123Q126 119 133 96" fill="#ed791e"/>
      {!closed && <path d="M70 95Q100 103 130 95Q100 139 70 95" fill="#50233b"/>}
      {!closed && <path d="M87 112Q100 102 113 112Q100 123 87 112" fill="#ff7489"/>}
      <path d="M66 95Q79 95 85 90Q100 78 115 90Q121 95 134 95Q123 103 100 108Q77 103 66 95" fill="#ffad19"/>
      <path d="M66 95Q79 95 85 90Q100 78 115 90Q121 95 134 95Q110 97 100 102Q90 97 66 95" fill="#ffdd51"/>
      <Pair><ellipse cx="93" cy="92" rx="2.7" ry="2" fill="#b96221"/></Pair>
      {mood === 'surprised' && <ellipse cx="100" cy="106" rx="6" ry="8" fill="#50233b"/>}
      {closed && mood !== 'surprised' && <path d="M76 100Q100 115 124 100" stroke="#9e4620" strokeWidth="3.5" fill="none" strokeLinecap="round"/>}
      <Goggles/>
    </g>
  </>
}
