import type { RugoMood } from './expressions'

function Forearm({ left, raised }: { left: boolean; raised: boolean }) {
  return <g transform={left ? 'translate(200 0) scale(-1 1)' : undefined}>
    {raised ? <g className="rugo-wave">
      <path d="M129 140Q150 139 158 128Q165 117 175 125Q186 137 166 149Q148 161 131 157" fill="#dc4e1c"/>
      <path d="M128 138Q150 135 157 125Q163 114 169 121Q178 117 179 127Q183 137 162 146Q150 153 130 151" fill="#ff8c2d"/>
      <path d="M165 126L169 121M172 130L178 126" stroke="#ef5b20" strokeWidth="2.5" strokeLinecap="round"/>
    </g> : <g>
      <path d="M128 141Q142 136 154 149Q165 159 156 167Q148 175 130 161" fill="#df4b1a"/>
      <path d="M128 141Q139 135 151 146Q159 145 161 154Q162 166 152 166Q143 166 131 157" fill="#ff8128"/>
      <path d="M149 151l4-4M154 155l5-3" stroke="#ef5b20" strokeWidth="2.5" strokeLinecap="round"/>
    </g>}
  </g>
}

function Foot({ right = false }: { right?: boolean }) {
  return <g transform={`translate(${right ? 130 : 70} 0)`}>
    <g className={right ? 'rugo-foot rugo-foot-right' : 'rugo-foot'}>
      <rect x="-19" y="172" width="38" height="24" rx="12" fill="#eb571d"/>
      <ellipse cy="181" rx="19" ry="11" fill="#ff902d"/>
      <path d="M-14 191Q-12 181-7 192ZM-4 193Q0 180 4 193ZM7 192Q12 181 14 191Z" fill="#fff0c4"/>
    </g>
  </g>
}

export function Body({ mood }: { mood: RugoMood }) {
  const cheer = mood === 'celebrate'
  return <>
    <g className="rugo-tail">
      <path d="M122 151C152 167 181 163 193 135Q196 131 196 137C193 174 164 193 122 184Z" fill="#e95020"/>
      <path d="M122 148C154 165 181 161 193 135Q196 131 196 137Q184 180 123 176Z" fill="#ff862d"/>
      <path d="M150 158Q155 159 161 158L157 170ZM167 157L176 153L175 164ZM181 150L188 144L187 153Z" fill="#da501e"/>
    </g>
    <path d="M62 125C30 178 71 191 100 191S170 178 138 125" fill="#f9671e"/>
    <ellipse cx="100" cy="163" rx="30" ry="24" fill="#ffde97"/>
    <Foot/>
    <Foot right/>
    <path className="rugo-scarf" d="M67 136Q36 118 12 148L30 147L28 159Q53 157 67 136" fill="#008678"/>
    <Forearm left raised={cheer}/>
    <Forearm left={false} raised={cheer || mood === 'happy' || mood === 'curious'}/>
    <path d="M55 122Q100 133 145 122L142 140L97 158L58 140Z" fill="#008678"/>
    <path d="M55 125Q98 137 145 125L142 137L97 151L58 136Z" fill="#23c7a5"/>
    <path d="M97 135l3 5 6 1-6 3-3 5-3-5-6-3 6-1Z" fill="#fff3ae"/>
  </>
}
