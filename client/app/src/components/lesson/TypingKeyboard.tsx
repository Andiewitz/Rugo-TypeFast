import { motion } from 'motion/react'
import { SPRING } from '../../motion/tokens'
import { describeLessonCharacter } from './characters'

const rows = ['`1234567890-=', 'qwertyuiop[]\\', "asdfghjkl;'", 'zxcvbnm,./']
const shifted: Record<string, string> = { '~':'`', '!':'1', '@':'2', '#':'3', '$':'4', '%':'5', '^':'6', '&':'7', '*':'8', '(':'9', ')':'0', '_':'-', '+':'=', '{':'[', '}':']', '|':'\\', ':':';', '"':"'", '<':',', '>':'.', '?':'/' }
const fingers: Record<string, string> = { '`':'left pinky', '1':'left pinky', '2':'left ring finger', '3':'left middle finger', '4':'left index finger', '5':'left index finger', '6':'right index finger', '7':'right index finger', '8':'right middle finger', '9':'right ring finger', '0':'right pinky', a:'left pinky', q:'left pinky', z:'left pinky', s:'left ring finger', w:'left ring finger', x:'left ring finger', d:'left middle finger', e:'left middle finger', c:'left middle finger', f:'left index finger', r:'left index finger', v:'left index finger', g:'left index finger', t:'left index finger', b:'left index finger', h:'right index finger', y:'right index finger', n:'right index finger', j:'right index finger', u:'right index finger', m:'right index finger', k:'right middle finger', i:'right middle finger', ',':'right middle finger', l:'right ring finger', o:'right ring finger', '.':'right ring finger', ';':'right pinky', p:'right pinky', '/':'right pinky', ' ':'thumb' }

export function TypingKeyboard({ nextKey, hasError = false }: { nextKey: string | undefined; hasError?: boolean }) {
  const character = hasError ? undefined : nextKey
  const key = character ? (shifted[character] || character.toLowerCase()) : undefined
  const needsShift = character ? Boolean(shifted[character]) || (/[A-Z]/.test(character)) : false
  const name = character ? describeLessonCharacter(character) : 'none'
  const keyLabel = needsShift ? (key || '').toUpperCase() : (name === character ? name.toUpperCase() : name)
  const hint = hasError ? 'Backspace to correct the highlighted mistake' : character ? `${needsShift ? 'Shift + ' : ''}${keyLabel}: ${fingers[key || ''] || (character === '\n' ? 'press Enter' : character === '\t' ? 'press Tab' : 'find the next key')}` : 'Exercise complete!'
  return <div className="typing-keyboard" aria-label={hasError ? 'Correct the highlighted mistake before continuing' : `Next key: ${name}`}>
    <motion.div key={hint} className={`finger-hint ${hasError ? 'is-error' : ''}`} initial={{ opacity: 0, y: 6, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={SPRING.snappy}>↑ &nbsp;{hint}</motion.div>
    <p className="keyboard-guide-caption">Keyboard guide · use your keyboard to type</p>
    <div className="keyboard-rows" aria-hidden="true">{rows.map((row, i) => <div className={`keyboard-row keyboard-row-${i}`} key={row}>{[...row].map(char => <span className={`keyboard-key ${'asdfjkl;'.includes(char) ? 'home-key' : ''} ${key === char ? 'active-key' : ''}`} key={char}>{char}</span>)}</div>)}<div className={`keyboard-space ${key === ' ' ? 'active-key' : ''}`}>SPACE</div></div>
  </div>
}
