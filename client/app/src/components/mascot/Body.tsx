import type { RugoMood } from './expressions'

function Paw({ left, raised }: { left: boolean; raised: boolean }) {
  return <g transform={left ? 'translate(200 0) scale(-1 1)' : undefined}>
    <g className={raised ? 'rugo-wave' : 'rugo-rest'}>
      <path d="M127 141Q144 137 156 151Q169 164 160 171Q151 181 131 164" fill="#df4b1a"/>
      <path d="M128 141Q142 134 154 148Q161 145 164 151L166 158Q168 166 159 169Q149 174 132 159" fill="#ff8128"/>
      <path d="M151 152l4-4M156 157l6-4" stroke="#ef5b20" strokeWidth="2.5" strokeLinecap="round"/>
    </g>
  </g>
}

export function Body({ mood }: { mood: RugoMood }) {
  const cheer = mood === 'celebrate'
  return <>
    <g className="rugo-tail">
      <path d="M124 161Q169 203 189 141Q190 196 125 184" fill="#e95020"/>
      <path d="M124 158Q165 192 189 141Q183 190 129 180" fill="#ff862d"/>
      <path d="M185 155Q167 149 179 132L182 139Q190 134 187 122Q210 148 185 155" fill="#ffb124"/>
      <path d="M186 154Q180 146 189 141Q195 151 186 154" fill="#fff3a9"/>
    </g>
    <path d="M59 120Q40 113 23 126L35 134L30 150Q52 143 59 155M141 120Q160 113 177 126L165 134L170 150Q148 143 141 155" fill="#db491e"/>
    <path d="M62 125C30 178 71 191 100 191S170 178 138 125" fill="#f9671e"/>
    <ellipse cx="100" cy="163" rx="30" ry="24" fill="#ffde97"/>
    <g fill="#eb571d">
      <rect x="52" y="172" width="37" height="24" rx="12"/>
      <rect x="111" y="172" width="37" height="24" rx="12"/>
    </g>
    <g fill="#ff902d">
      <ellipse cx="70" cy="181" rx="18" ry="11"/>
      <ellipse cx="130" cy="181" rx="18" ry="11"/>
    </g>
    <Paw left raised={cheer}/>
    <Paw left={false} raised={cheer || mood === 'happy' || mood === 'curious'}/>
    <g fill="#008678">
      <path d="M67 136Q36 118 12 148L30 147L28 159Q53 157 67 136"/>
      <path d="M55 122Q100 133 145 122L142 140L97 158L58 140Z"/>
    </g>
    <path d="M55 125Q98 137 145 125L142 137L97 151L58 136Z" fill="#23c7a5"/>
    <path d="M97 135l3 5 6 1-6 3-3 5-3-5-6-3 6-1Z" fill="#fff3ae"/>
  </>
}
