import type { ReactNode } from 'react'
import type { RugoMood } from './expressions'
import { Eye } from './Head'

export type DinoProps = { mood: RugoMood; small: boolean }

export function Pair({ children, center = 100 }: { children: ReactNode; center?: number }) {
  return <>{children}<g transform={`translate(${center*2} 0) scale(-1 1)`}>{children}</g></>
}

export function Eyes({ mood, y = 74, spread = 30, lashes = false }: {
  mood: RugoMood; y?: number; spread?: number; lashes?: boolean
}) {
  return <g transform={'translate(0 ' + (y - 74) + ')'}>
    {lashes && mood !== 'proud' && mood !== 'celebrate' && <Pair>
      <path d={`M${86-spread} 65q-5 0-8-6m11 1q-5-2-6-7`} fill="none" stroke="#492448" strokeWidth="3.5" strokeLinecap="round"/>
    </Pair>}
    <Eye x={100-spread} mood={mood}/><Eye x={100+spread} mood={mood}/>
  </g>
}

// Mirroring is outside the animated group so a wave never reverses sides.
export function Arms({ mood, skin, shade, cuff, claws = false }: {
  mood: RugoMood; skin: string; shade: string; cuff: string; claws?: boolean
}) {
  return <>{[true, false].map(left => {
    const raised = mood === 'celebrate' || (!left && (mood === 'happy' || mood === 'curious'))
    return <g key={String(left)} transform={left ? 'translate(200 0) scale(-1 1)' : undefined}>
      <g className={raised ? 'rugo-wave' : undefined}>
        <g transform={raised ? 'rotate(-52 134 146)' : undefined}>
          <path d="M129 139Q146 137 158 152C169 165 156 177 143 169L127 155" fill={shade}/>
          <path d="M130 138Q142 136 154 148Q165 149 161 160Q155 172 143 163L131 157" fill={skin}/>
          <path d="M127 137Q137 134 148 142L135 161L124 157" fill={cuff}/>
          <path d="M147 143L136 159" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".7"/>
          {claws ? <g fill="#fff4d3" stroke="#008375" strokeWidth="1.8" strokeLinejoin="round">
            <path d="M155 150Q174 149 176 164Q166 158 156 157"/>
            <path d="M152 158Q168 159 167 174Q161 166 152 165"/>
            <path d="M145 163Q157 166 153 177L142 167"/>
          </g> : <path d="M151 153l4-5m1 10 5-3" fill="none" stroke={shade} strokeWidth="2.5" strokeLinecap="round"/>}
        </g>
      </g>
    </g>
  })}</>
}

export function Feet({ skin, shade, shoes = false }: { skin: string; shade: string; shoes?: boolean }) {
  return <>{[70, 130].map(x => <g key={x} transform={`translate(${x} 0)`}>
    <g className={'rugo-foot' + (x > 100 ? ' rugo-foot-right' : '')}>
      <rect x="-19" y="172" width="38" height="24" rx="12" fill={shade}/>
      <ellipse cy="181" rx="19" ry="11" fill={skin}/>
      {shoes ? <g fill="#fff9e7">
        <path d="M-19 184Q0 189 19 184Q18 194 0 194T-19 184"/>
        <path d="M-5 175h10m-11 6h12" stroke="#fff9e7" strokeWidth="3" strokeLinecap="round"/>
      </g> : <path d="M-14 191Q-12 181-7 192ZM-4 193Q0 180 4 193ZM7 192Q12 181 14 191Z" fill="#fff7da"/>}
    </g>
  </g>)}</>
}
