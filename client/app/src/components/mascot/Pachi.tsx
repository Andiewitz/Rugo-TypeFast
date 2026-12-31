import type { DinoProps } from './Parts'
import { Arms, Eyes, Feet, Pair } from './Parts'
import { Smile } from './Head'

const green = '#9ad942'
const shade = '#61ab34'

function Dome() {
  return <>
    <path d="M40 62C42-14 158-14 160 62" fill="#2985a7"/>
    <path d="M44 61C45-11 147-14 152 55" fill="#3fc4d9"/>
    <path d="M60 35Q70 18 91 17" fill="none" stroke="#adfbef" strokeWidth="7" strokeLinecap="round"/>
    <circle cx="102" cy="16" r="3.5" fill="#adfbef"/>
    <path d="M40 48Q100 27 160 48L164 64Q100 49 36 64Z" fill={shade}/>
    <Pair>
      <path d="M50 67Q24 69 27 52Q28 48 45 49Q29 42 39 32Q44 30 59 41" fill="#ffcf6d"/>
      <path d="M43 84Q27 83 23 69Q22 63 40 67Z" fill="#fff1b2"/>
      <circle cx="43" cy="57" r="11" fill="#ffdf8a"/>
      <circle cx="44" cy="54" r="10" fill="#fff5c5"/>
      <circle cx="61" cy="49" r="11" fill="#ffdf8a"/>
      <circle cx="61" cy="46" r="10" fill="#fff5c5"/>
      <circle cx="80" cy="45" r="11" fill="#ffdf8a"/>
      <circle cx="80" cy="42" r="10" fill="#fff5c5"/>
    </Pair>
    <circle cx="100" cy="43" r="12" fill="#ffdf8a"/>
    <circle cx="100" cy="40" r="11" fill="#fff5c5"/>
  </>
}

export function Pachi({ mood, small }: DinoProps) {
  return <>
    {!small && <>
      <g className="rugo-tail">
        <path d="M119 154Q156 174 192 147Q188 184 123 184" fill={shade}/>
        <path d="M122 150Q159 170 191 143Q194 141 192 149Q175 177 124 176" fill={green}/>
        <path d="M163 158l4 8 4-10M176 153l6 6 2-10" fill={shade}/>
      </g>
      <Arms mood={mood} skin={green} shade={shade} cuff="#19599a"/>
      {/* Rugby shirt and ribbed cuffs. */}
      <path d="M63 122Q45 154 58 178Q100 197 142 178Q155 154 137 122" fill="#175894"/>
      <path d="M62 130Q51 154 57 172Q100 189 143 172Q149 154 138 130" fill="#277cd1"/>
      <path d="M56 148Q100 158 144 148L145 160Q100 172 55 160" fill="#ffca3c"/>
      <path d="M68 130L86 151L100 139L115 151L132 130" fill="#fffcea"/>
      <circle cx="100" cy="151" r="3" fill="#164480"/>
      <Feet skin={green} shade={shade}/>
    </>}
    <g className="rugo-head">
      <path d="M100 28Q36 28 35 84C20 122 59 140 100 140S180 122 165 84Q164 28 100 28" fill={shade}/>
      <path d="M100 26Q36 26 35 82C20 115 59 133 100 133S180 115 165 82Q164 26 100 26" fill={green}/>
      <Dome/>
      <Pair>
        <ellipse cx="48" cy="105" rx="12" ry="6" fill="#ff9c65"/>
        <path d="M36 87L45 86L38 80" fill={shade}/>
      </Pair>
      <path d="M100 90C75 90 51 107 67 121Q100 148 133 121C149 107 125 90 100 90" fill="#fff3af"/>
      <Eyes mood={mood} y={80} spread={30}/>
      <g className="pachi-specs" stroke="#233054" fill="none" strokeWidth="5">
        <path d="M91 80Q100 73 109 80M36 75L48 76M164 75L152 76"/>
        <Pair>
          <circle cx="70" cy="80" r="22.5"/>
          <path d="M53 74Q55 67 62 64" stroke="#fff" strokeWidth="3" strokeLinecap="round"/>
        </Pair>
      </g>
      <Pair><circle cx="93" cy="99" r="2.8" fill="#859437"/></Pair>
      <g transform="translate(15 11) scale(.85 .91)"><Smile mood={mood} teeth={false}/></g>
    </g>
  </>
}
