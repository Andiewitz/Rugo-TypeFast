import type { DinoProps } from './Parts'
import { Arms, Eyes, Feet, Pair } from './Parts'
import { Smile } from './Head'

const pink = '#ff6790'
const berry = '#d1396b'

function Heart() {
  return <path d="M0 8C-14-1-6-12 0-5C6-12 14-1 0 8" fill="#fff5aa"/>
}

export function Sauria({ mood, small }: DinoProps) {
  return <>
    {!small && <>
      <g className="rugo-tail">
        <path d="M126 150Q162 176 195 130Q198 181 122 185" fill={berry}/>
        <path d="M125 147Q166 172 193 128Q197 123 195 135Q180 177 131 175" fill={pink}/>
        <path d="M165 155L174 150L173 162ZM177 148L187 139L186 151Z" fill={berry}/>
      </g>
      <Arms mood={mood} skin={pink} shade={berry} cuff="#8053e5"/>
      <path d="M67 124L57 172Q100 193 143 172L133 124Z" fill="#7643d6"/>
      <Feet skin={pink} shade={berry}/>
      <path d="M63 150L46 171Q53 181 73 177Q87 186 100 180Q115 187 127 177Q147 181 154 171L137 150" fill="#6530bb"/>
      <path d="M65 148L47 168Q54 177 73 173Q85 180 100 176Q115 180 127 173Q147 177 153 168L135 148" fill="#b28aff"/>
      <Pair><path d="M66 173Q71 161 82 152L75 174" fill="#9865ef"/></Pair>
      <path d="M99 154L95 177L105 177Z" fill="#9865ef"/>
      <path d="M62 145Q100 155 138 145L138 153Q100 164 62 153" fill="#7b42d7"/>
      <Pair><path d="M62 122C64 150 85 153 100 137V121" fill="#fff6ef"/></Pair>
      <g transform="translate(100 149)">
        <g className="sauria-bow">
          <Pair center={0}>
            <path d="M-1 0Q-29-22-26 1Q-28 20-1 5L-12 17L-1 15Z" fill="#ff467c"/>
            <path d="M-3 0Q-21-8-25-7Q-22-20-3 0" fill="#ff91aa"/>
          </Pair>
          <circle r="10" fill="#d32660"/><Heart/>
        </g>
      </g>
    </>}
    <g className="rugo-head">
      <path d="M100 19C59 19 33 50 36 78C17 110 44 138 100 138S183 110 164 78C167 50 141 19 100 19" fill={berry}/>
      <path d="M100 17C60 17 32 48 36 75C17 106 44 131 100 131S183 106 164 75C168 48 140 17 100 17" fill={pink}/>
      <path d="M76 26Q79 12 107 6L101 17Q121 10 135 20L117 27" fill={pink}/>
      <Pair>
        {/* Short paired crests run along the brows. */}
        <path d="M36 59Q40 32 60 29Q73 29 87 47Q57 39 36 59" fill={berry}/>
        <path d="M36 53Q39 29 59 24Q71 23 84 42Q56 33 36 53" fill="#ff8aa6"/>
        <path d="M44 39Q48 29 60 29L69 35Q54 33 44 39" fill="#ffc2c0"/>
        <path d="M49 55Q60 42 78 49" fill="none" stroke="#9c245e" strokeWidth="5" strokeLinecap="round"/>
        <path d="M34 78L44 77L35 69ZM33 81L43 85L30 89Z" fill={berry}/>
        <ellipse cx="49" cy="98" rx="13" ry="7" fill="#f33d72"/>
        <circle cx="46" cy="96" r="1.8" fill="#ffbdbe"/>
        <circle cx="52" cy="98" r="1.6" fill="#ffbdbe"/>
      </Pair>
      <Eyes mood={mood} spread={32} y={76} lashes/>
      <path d="M100 84Q79 84 70 98C46 102 52 126 75 132Q100 138 125 132C148 126 154 102 130 98Q121 84 100 84" fill="#ffd5c7"/>
      <Pair>
        <ellipse cx="91" cy="96" rx="3.2" ry="2.7" fill="#b74a66"/>
        <path d="M62 105Q66 99 73 100" stroke="white" strokeWidth="3" strokeLinecap="round" fill="none"/>
      </Pair>
      <Smile mood={mood}/>
      <g transform="translate(133 26) rotate(22)">
        <path d="M-9-5Q-20-18-23-2Q-25 10-11 7L11 7Q27 10 23-6Q22-18 10-8" fill="#6831c4"/>
        <path d="M0-3Q-24-26-22-3Q-24 16 0 2Q22 15 22-6Q21-22 0-3" fill="#aa7aff"/>
        <circle r="10" fill="#8346da"/><Heart/>
      </g>
    </g>
  </>
}
