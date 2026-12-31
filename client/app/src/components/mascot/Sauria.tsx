import type { DinoProps, RugoMood } from './expressions'
import './Sauria.css'

const blush = '#ff7190'
const rose = '#da3564'
const plum = '#41203f'

// The far eye is narrower and higher on the turned face. Change the lids
// along with the gaze so she can glance, wink or soften her expression.
function Eyes({ mood }: { mood: RugoMood }) {
  const surprised = mood === 'surprised'
  const wink = mood === 'happy'
  const closed = mood === 'celebrate' || mood === 'proud'
  const soft = mood === 'encourage' || mood === 'curious'
  const dx = mood === 'thinking' ? 5 : soft ? 3 : 0
  const dy = mood === 'thinking' ? -2 : soft ? 1 : 0
  return <>
    <g fill="none" stroke="#99254b" strokeWidth="3.5" strokeLinecap="round">
      <path d={soft ? 'M48 38Q53 39 60 33' : 'M48 37Q54 31 60 34'}/>
      <path d={soft ? 'M84 29Q94 35 106 32' : 'M84 32Q98 20 109 29'}/>
    </g>
    {closed ? <path d="M43 52Q51 42 62 51" stroke={plum} strokeWidth="4.5" fill="none" strokeLinecap="round"/> :
      <g className="sauria-eye">
        <path d="M44 58Q43 39 54 40Q66 40 64 58L57 67Z" fill="white"/>
        <ellipse cx={52+dx} cy={53+dy} rx={surprised ? 4 : 6} ry={surprised ? 6 : 10} fill={plum}/>
        <circle cx={54+dx} cy={50+dy} r={surprised ? 1.2 : 1.9} fill="white"/>
        <path d="M43 55Q40 41 35 39Q42 41 45 44Q56 31 64 49Q51 40 43 55" fill={plum}/>
      </g>}
    {(closed || wink) && <g className={wink ? 'sauria-wink' : undefined} stroke={plum} fill="none" strokeWidth="5" strokeLinecap="round">
      <path d={wink ? 'M83 55Q95 59 108 49L113 44' : 'M83 54Q95 39 109 52L115 49'}/>
      <path d="M105 51l10 1" strokeWidth="3"/>
    </g>}
    {!closed && <g className={wink ? 'sauria-eye sauria-open' : 'sauria-eye'}>
      <path d={surprised || soft ? 'M81 52C81 29 112 31 111 51C110 75 80 74 81 52' :
        'M81 50Q91 40 110 46Q110 64 96 66Q81 67 81 50'} fill="white"/>
      <ellipse cx={90+dx} cy={54+dy} rx={surprised ? 6 : 8} ry={surprised ? 7 : mood === 'thinking' ? 8 : 11} fill={plum}/>
      <circle cx={93+dx} cy={51+dy} r={surprised ? 1.6 : 2.6} fill="white"/>
      <path d={surprised || soft ? 'M80 53C79 34 99 31 107 40L115 35L112 42L120 40Q117 47 109 48Q97 27 80 53' :
        'M79 52Q84 37 107 42L114 36L112 42L121 40Q118 48 107 49Q91 43 79 52'} fill={plum}/>
    </g>}
  </>
}

function Snout({ mood }: { mood: RugoMood }) {
  const laugh = mood === 'celebrate' || mood === 'happy'
  return <>
    <path d="M21 81Q21 95 48 99C76 103 93 90 103 76L76 73Z" fill="#ffdbc3"/>
    <path d="M22 84C11 74 19 58 33 57Q53 56 67 62L85 70L99 73Q67 92 22 84" fill={blush}/>
    <path d="M27 68l2-2m12 0 3-2" stroke="#a42b56" strokeWidth="4.6" strokeLinecap="round"/>
    {mood === 'surprised' ? <ellipse cx="58" cy="86" rx="6" ry="7" fill={plum}/> :
      mood === 'thinking' ? <path d="M38 85Q57 88 71 84" fill="none" stroke={plum} strokeWidth="3.4" strokeLinecap="round"/> :
      <g>
        {laugh && <>
          <path d="M37 84Q71 88 96 73Q77 103 50 95Z" fill={plum}/>
          <path d="M49 94Q58 87 75 91Q62 98 49 94" fill="#ff6485"/>
        </>}
        <path d="M23 82C40 88 75 87 96 73" stroke={plum} strokeWidth="3.5" fill="none" strokeLinecap="round"/>
        <path d="M78 82Q84 92 88 77" fill="#fff"/>
      </g>}
  </>
}

function SauriaHead({ mood }: { mood: RugoMood }) {
  return <g className="sauria-head">
    <path d="M24 86C23 62 39 31 64 23Q99 2 128 26Q141 35 144 54L154 59L143 67Q131 100 78 101C45 109 26 100 24 86" fill={rose}/>
    <path d="M26 83Q32 38 61 22Q99 3 128 24Q144 34 144 53L154 56L143 64Q127 95 81 97L45 95Z" fill={blush}/>
    {/* The swept brow ridges and tapered muzzle define the profile. */}
    <path d="M35 53Q44 10 72 19L64 27Q47 29 35 53M72 37Q89 5 121 13L113 20Q89 17 72 37" fill={rose}/>
    <path d="M38 43Q43 13 73 16L64 23Q46 24 38 43M75 30Q91 4 123 11L114 17Q96 13 75 30" fill="#ff99a6"/>
    <path d="M142 43L130 48L145 50M146 56L131 60L141 63" fill={rose}/>
    <Eyes mood={mood}/>
    <ellipse cx="114" cy="70" rx="14" ry="8" fill="#fa4370" transform="rotate(-12 114 70)"/>
    <path d="M107 70l2-3m5 2 2-3m5 2 1-2" stroke="#ffc7c7" strokeWidth="2.8" strokeLinecap="round"/>
    <Snout mood={mood}/>
    <g transform="translate(128 23) rotate(24)">
      <g className="sauria-bow">
        <path d="M1-3Q-24-32-23-4Q-24 19 1 5C30 23 31 6 27-8Q25-21 1-3" fill="#6233ab"/>
        <path d="M0 0C-26-34-26-3-19 7Q-14 11 0 3Q29 17 26-6Q25-22 0 0" fill="#ac80ff"/>
        <path d="M-15-6L1 0L19-6Q13 5 0 4Q-13 3-15-6" fill="#8751e5"/>
        <circle r="9" fill="#6632b0"/>
        <path d="M0 7C-16-4-5-10 0-4C6-11 15-3 0 7" fill="#ffe487"/>
      </g>
    </g>
  </g>
}

function Step({ kick }: { kick: boolean }) {
  return <>
    <path d="M84 141L103 149L90 183L76 181Z" fill={rose}/>
    <path d="M77 176Q55 181 60 193Q64 199 91 196Q99 193 90 178L84 184Z" fill="#6835ac"/>
    <path d="M58 190Q60 179 75 178L82 185L90 180L93 190Q76 195 58 190" fill="#ab7afa"/>
    <g transform={kick ? 'rotate(-49 116 151)' : undefined}>
      <g className="sauria-step">
        <path d="M104 149L114 184L130 181L126 144Z" fill={blush}/>
        <path d="M113 179Q89 187 99 196Q107 200 133 195Q139 190 129 178L122 184Z" fill="#6635ac"/>
        <path d="M98 192Q97 183 113 179Q121 190 130 179L134 190Q115 195 98 192" fill="#bd92ff"/>
      </g>
    </g>
  </>
}

function Dress() {
  return <>
    <path d="M78 106Q91 113 110 98Q130 104 126 130L81 136Q72 123 78 106" fill="#753dca"/>
    <path d="M78 103Q91 114 110 99Q116 112 93 118Q79 118 78 103" fill="#fff4dd"/>
    <path d="M83 127Q113 134 126 122Q140 138 160 145Q158 154 141 155Q126 169 110 163Q89 172 72 163Q56 161 56 151Z" fill="#603196"/>
    <path d="M83 128L125 122Q136 134 160 142Q156 152 139 150Q127 162 110 158Q92 167 75 158Q62 160 56 150Q72 144 83 128" fill="#a676fe"/>
    <path d="M75 158Q85 138 96 132L86 152L96 159ZM110 158L108 132Q113 146 123 155ZM139 150L117 127Q138 144 152 146Z" fill="#8d55df"/>
    <path d="M80 125Q96 132 126 119L129 127Q97 140 81 132" fill="#f04476"/>
    <path d="M91 140C70 127 83 118 90 126C99 116 110 127 91 140" fill="#ffda60"/>
  </>
}

export function Sauria({ mood, small }: DinoProps) {
  if (small) return <SauriaHead mood={mood}/>
  const dance = mood === 'happy' || mood === 'celebrate'
  return <>
    <g className="sauria-tail">
      <path d="M111 126C147 164 170 136 170 108Q173 83 196 87C178 99 196 131 164 150Q144 164 110 154Z" fill={rose}/>
      <path d="M119 124C149 150 168 132 170 106Q173 83 196 87C175 92 190 122 161 143Q138 154 119 141Z" fill={blush}/>
      <path d="M171 106L179 109L169 113M166 123L174 127L161 130M152 136L157 142L143 138" fill={rose}/>
    </g>
    <path d="M116 77Q100 96 121 112L81 121L85 85" fill={blush}/>
    <path d="M77 90L100 90L92 116H76Z" fill="#ffdbc3"/>
    <Step kick={dance}/>
    <g className="sauria-arm">
      {dance || mood === 'curious' ?
        <g>
          <path d="M85 112Q55 133 38 111Q32 102 29 109L22 108Q17 111 22 115Q17 120 34 122Q58 146 88 124" fill={rose}/>
          <path d="M21 115L27 117" stroke="#b82455" strokeWidth="1.8" strokeLinecap="round"/>
          <path d="M22 109L18 106Q16 111 20 112M22 116L17 114Q17 119 22 119" fill="#fff3d9"/>
        </g> :
        <path d="M87 110Q69 110 66 126L55 127Q48 133 56 139Q78 143 87 125" fill={rose}/>}
      <path d="M83 108Q72 106 66 115L75 130L88 122" fill="#9a64ef"/>
    </g>
    <Dress/>
    {mood === 'celebrate' ?
      <path d="M114 104Q141 117 155 91Q163 79 169 86Q176 95 162 103Q141 138 114 122" fill={blush}/> :
      <path d="M119 107Q151 119 132 135Q119 144 115 132Q116 125 127 125L112 119" fill={blush}/>}
    {mood !== 'celebrate' && <path d="M116 132l4-3m0 7 4-4" stroke={rose} strokeWidth="1.9" strokeLinecap="round"/>}
    <path d="M107 107Q119 97 131 111L123 126Q112 122 107 107" fill="#ad7bfb"/>
    <SauriaHead mood={mood}/>
  </>
}
