import type { RugoMood } from './expressions'

function HindLeg({ far }: { far: boolean }) {
  return <g transform={far ? 'translate(45 -5) scale(.98 1)' : undefined}>
    <g className={far ? 'rugo-far-leg' : 'rugo-near-leg'}>
      <path d="M76 148C69 165 79 171 87 176L79 189L84 204H121Q126 190 108 187L115 172Q127 147 100 143Z" fill={far ? '#dc501d' : '#f66921'}/>
      <path d="M78 196Q80 183 100 185Q116 183 124 195Q131 207 118 207H87Q76 207 78 196" fill={far ? '#ef6922' : '#ff8c2d'}/>
      {[94,106,118].map((x,i) => <path key={x} transform={`translate(${x} ${i === 1 ? 199 : 198})`}
        d="M-4 5Q-2 -7 4 0L7 5Q8 8 3 8H0Q-5 8 -4 5" fill="#fff0c4"/>)}
    </g>
  </g>
}

export function Body({ mood }: { mood: RugoMood }) {
  const cheer = mood === 'celebrate'
  return <>
    <g className="rugo-tail">
      <path d="M107 141C72 147 32 147 9 114Q4 109 6 119C14 159 51 182 95 181Z" fill="#e65a1e"/>
      <path d="M103 137C69 147 31 143 9 114Q4 109 6 119C24 159 53 166 95 170Z" fill="#ff842b"/>
      <path d="M24 129L37 136L36 146Z M46 139L59 141L53 154Z M66 141L81 141L72 157Z" fill="#d54b1b"/>
    </g>
    <HindLeg far/>
    <path d="M84 114C84 130 67 139 72 159Q80 189 125 187C157 185 163 155 152 115Z" fill="#f86c20"/>
    <path d="M107 161Q115 143 151 137C161 171 138 193 108 182Z" fill="#ffda92"/>
    <path d="M99 146Q68 137 70 161Q71 178 93 182L104 175Z" fill="#ff882a"/>
    <HindLeg far={false}/>
    <path d="M76 160Q77 137 101 143Q121 147 115 166Q113 177 102 182Q78 183 76 160" fill="#ff882a"/>
    <path d="M80 155L94 152L84 164ZM93 167L100 161L99 169Z" fill="#f26520"/>
    <g fill="#008878">
      <path d="M99 122Q67 105 42 122L58 126L53 137Q78 135 99 122"/>
      <path d="M85 112Q123 126 157 115L152 138L133 150L87 133Z"/>
    </g>
    <path d="M86 119Q121 133 156 120L155 134L134 144L87 129Z" fill="#22c8a4"/>
    <path d="M134 130l3 5 6 1-6 3-3 5-3-5-6-3 6-1Z" fill="#fff3ae"/>
    <g className={cheer ? 'rugo-cheer' : ''}>
      <g className="rugo-far-arm">
        <path d="M153 143Q156 153 168 150Q175 151 171 160Q152 169 147 149Z" fill="#dc581e"/>
        <path d="M165 151Q170 149 173 154L166 154M166 156L172 156L172 160L166 159" fill="#ffe4a8"/>
      </g>
      <g className="rugo-near-arm">
        <path d="M109 141Q102 147 112 158Q119 165 130 161Q139 157 133 150L122 151L119 142Z" fill="#df541c"/>
        <path d="M108 140Q103 145 112 154Q117 160 130 157L134 153Q135 147 121 149Q116 137 108 140" fill="#ff962f"/>
        <path d="M129 150L134 151L136 155L130 154M127 155L132 157L132 160L127 159" fill="#fff1ca"/>
      </g>
    </g>
  </>
}
