import type { RugoMood } from './expressions'

function Eye({ far, mood }: { far: boolean; mood: RugoMood }) {
  const look = mood === 'curious' ? 5 : mood === 'thinking' ? -4 : far ? -2 : 2
  return <g transform={far ? 'translate(178 50) scale(.82 .79)' : 'translate(112 60)'}>
    {mood === 'celebrate' || mood === 'proud'
      ? <path d="M-13 4Q0 -13 13 4" fill="none" stroke="#322039" strokeWidth="6" strokeLinecap="round"/>
      : <g className="rugo-eye">
          <ellipse rx="19" ry="23" fill="#fff"/>
          <g transform={`translate(${look} ${mood === 'thinking' ? -4 : mood === 'curious' ? 4 : 1})`}>
            <ellipse rx="13" ry={mood === 'surprised' ? 13 : 18} fill="#241c39"/>
            <path d="M-10 8Q0 14 10 8Q0 23 -10 8" fill="#665296"/>
            <circle cx="4" cy="-7" r="5" fill="white"/>
            <circle cx="-5" cy="4" r="2.4" fill="white"/>
          </g>
        </g>}
  </g>
}

function Smile({ mood }: { mood: RugoMood }) {
  if (mood === 'surprised') return <ellipse cx="166" cy="106" rx="10" ry="12" fill="#552037"/>
  if (mood === 'idle' || mood === 'proud') {
    return <>
      <path d="M125 98Q152 115 196 99" fill="none" stroke="#63233a" strokeWidth="4" strokeLinecap="round"/>
      <path d="M134 105L140 113L145 107Z" fill="white"/>
    </>
  }
  if (mood === 'thinking' || mood === 'encourage' || mood === 'curious') {
    return <path d={mood === 'thinking' ? 'M145 109Q157 103 170 107' : 'M123 98Q148 116 191 102'}
      stroke="#63233a" strokeWidth="4.5" strokeLinecap="round" fill="none"/>
  }
  return <g>
    <path d="M119 93Q152 104 202 94C186 128 135 130 119 93" fill="#50213a"/>
    <path d="M138 113Q155 102 176 115Q156 125 138 113" fill="#ff7580"/>
    <path d="M125 95L133 105L138 98M141 98L147 105L152 99M174 98L180 105L185 97M187 96L191 103L198 95" fill="#fffdf1"/>
  </g>
}

export function Head({ mood }: { mood: RugoMood }) {
  return <g className="rugo-head">
    {/* A deep skull with low, knobbly ridges continuing onto the nasal bridge. */}
    <path d="M67 73Q62 27 97 20Q105 11 119 14Q130 5 144 13Q155 7 164 16Q190 11 197 36Q202 44 201 60Q225 61 227 83Q232 101 205 110Q193 134 137 133Q81 131 70 101Z" fill="#d94b1d"/>
    <path d="M66 74Q60 32 91 20Q94 13 107 13Q114 5 128 10Q140 3 153 12Q161 9 171 16Q193 13 199 38L201 63Q177 84 196 103Q179 129 121 125Q63 119 66 74" fill="#ff822b"/>
    <path d="M69 55Q67 89 99 103L117 124Q63 117 66 74Z" fill="#f46921"/>
    <g fill="#da521e">
      <path d="M76 46Q79 29 94 27L85 41Z M74 62L73 53L85 48Z"/>
      <circle cx="81" cy="73" r="3.6"/><circle cx="88" cy="66" r="2.1"/>
      <circle cx="85" cy="80" r="2.1"/>
    </g>
    <path d="M93 33Q107 19 125 29M165 25Q178 17 189 27" fill="none" stroke="#ad391e" strokeWidth="6" strokeLinecap="round"/>
    <path d="M103 19L107 17M118 16L122 15M136 14L139 14M151 19L154 20" fill="none" stroke="#ffb44a" strokeWidth="6" strokeLinecap="round"/>
    <Eye far mood={mood}/><Eye far={false} mood={mood}/>
    <ellipse cx="100" cy="90" rx="13" ry="6" fill="#fa5350"/>
    <path d="M106 95C138 72 211 69 215 90C220 119 187 130 145 129Q110 128 106 95" fill="#ffdf9e"/>
    <Smile mood={mood}/>
    <path d="M115 92Q118 81 135 77Q137 64 150 64Q157 55 167 60Q175 53 186 59Q196 54 204 60C229 59 236 88 219 94Q172 103 115 92" fill="#ffa13a"/>
    <path d="M139 76Q143 65 154 68Q160 60 171 64Q178 58 187 63Q196 57 204 64" stroke="#ffbc56" strokeWidth="6" strokeLinecap="round" fill="none"/>
    <g fill="#db6327">
      <circle cx="143" cy="75" r="2"/><circle cx="151" cy="70" r="2.4"/>
      <circle cx="161" cy="67" r="2.5"/><circle cx="172" cy="65" r="2.5"/>
      <circle cx="183" cy="63" r="2.3"/><circle cx="194" cy="63" r="2.2"/>
      <circle cx="204" cy="65" r="1.9"/>
    </g>
    <g fill="#8e3a24">
      <ellipse cx="172" cy="82" rx="4.2" ry="5"/>
      <ellipse cx="212" cy="79" rx="3.4" ry="4.6"/>
    </g>
  </g>
}
