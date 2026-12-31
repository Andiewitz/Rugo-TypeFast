import type { DinoProps } from './Parts'
import { Arms, Eyes, Feet, Pair } from './Parts'

const mint = '#36d6ad'
const teal = '#009b89'

function Daisy() {
  return <g fill="#fffef3">
    {[0, 60, 120, 180, 240, 300].map(angle =>
      <ellipse key={angle} cy="-10" rx="6.6" ry="9.4" transform={`rotate(${angle})`}/>)}
    <circle r="8" fill="#ffac13"/><circle cy="-2" r="6" fill="#ffdf4e"/>
  </g>
}

export function Dai({ mood, small }: DinoProps) {
  const quiet = mood === 'surprised' || mood === 'thinking' || mood === 'encourage' || mood === 'curious'
  return <>
    {!small && <>
      <g className="rugo-tail">
        <path d="M124 151Q154 178 193 144Q193 188 128 184" fill={teal}/>
        <path d="M128 151Q165 170 192 137Q197 144 189 152L197 148Q189 180 128 178" fill={mint}/>
        <path d="M168 158L178 154L176 164M181 151L189 144L187 154" fill={teal}/>
      </g>
      <path d="M64 117Q37 160 65 179Q100 196 135 179Q163 161 136 117" fill="#ffe779"/>
      <path d="M60 149Q100 155 140 149Q153 189 100 189T60 149" fill="#ea554a"/>
      <path d="M57 151L74 149V122H85V149H115V122H126V149L143 151Q143 181 100 181T57 151" fill="#ff7966"/>
      <Pair><circle cx="80" cy="150" r="4.3" fill="#ffe76b"/></Pair>
      <path d="M84 157H116Q115 176 100 176T84 157" fill="#e6514e"/>
      <g transform="translate(100 164) scale(.46)"><Daisy/></g>
      <Arms mood={mood} skin={mint} shade={teal} cuff="#ffb129" claws/>
      <Feet skin={mint} shade={teal}/>
    </>}
    <g className="rugo-head">
      <path d="M100 24Q38 22 38 81L28 86L36 92L28 96Q39 137 100 137T172 96L164 92L172 86L162 81Q162 22 100 24" fill={teal}/>
      <path d="M100 22Q39 19 38 78L28 84L37 89L29 94Q39 130 100 130T171 94L163 89L172 84L162 78Q161 19 100 22" fill={mint}/>
      <path d="M71 33Q51 19 69 9Q70 17 86 19Q82 4 103 3Q96 12 106 22L114 27" fill={mint}/>
      <path d="M55 86Q55 50 76 54Q91 56 100 76Q109 56 124 54Q145 50 145 86Q165 106 135 124Q100 138 65 124Q35 106 55 86" fill="#e1ffdf"/>
      <path d="M55 49q6-9 17-6m55 0q10-3 16 6" stroke="#007b6e" strokeWidth="4.6" strokeLinecap="round" fill="none"/>
      <Eyes mood={mood} y={75} spread={30} lashes/>
      <Pair>
        <ellipse cx="49" cy="95" rx="13" ry="7" fill="#ff8c90"/>
        <path d="M44 94l-1 2m7-2-1 2" stroke="#ffceaa" strokeWidth="2.5" strokeLinecap="round"/>
      </Pair>
      {/* A broad, flared bill, with a separate lower jaw. */}
      <path d="M54 107C55 128 79 138 100 138S145 128 146 107" fill="#eb8424"/>
      {!quiet && <path d="M61 108Q100 116 139 108Q128 132 100 132T61 108" fill="#592340"/>}
      {!quiet && <path d="M80 127Q100 113 120 127Q100 137 80 127" fill="#ff6780"/>}
      <path d="M100 86Q84 86 75 95C63 100 49 96 51 107C53 119 80 118 100 118S147 119 149 107C151 96 137 100 125 95Q116 86 100 86" fill="#ffab18"/>
      <path d="M100 86Q84 86 75 95C66 99 49 97 52 105Q59 112 100 112T148 105C151 97 134 99 125 95Q116 86 100 86" fill="#ffda51"/>
      <Pair><ellipse cx="91" cy="97" rx="3.6" ry="2.4" fill="#c97520"/></Pair>
      {quiet && mood !== 'surprised' && <path d="M69 113Q100 127 131 113" stroke="#a34f26" strokeWidth="3.5" fill="none" strokeLinecap="round"/>}
      {mood === 'surprised' && <ellipse cx="100" cy="112" rx="7" ry="9" fill="#592340"/>}
      <g transform="translate(145 32) rotate(16)">
        <g className="dai-flower">
          <path d="M2 4Q9-22 30-15Q28 3 2 4M3 1Q-13-6-13-27Q2-25 3 1" fill="#008573"/>
          <Daisy/>
        </g>
      </g>
    </g>
  </>
}
