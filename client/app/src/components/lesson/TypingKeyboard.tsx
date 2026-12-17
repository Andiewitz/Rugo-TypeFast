import { motion } from 'motion/react'
import { SPRING } from '../../motion/tokens'
import { describeLessonCharacter } from './characters'
import { fingerForKey, layoutFor, type KeyboardLayoutId } from '../../keyboardLayouts.ts'

const shifted: Record<string, string> = { '~':'`', '!':'1', '@':'2', '#':'3', '$':'4', '%':'5', '^':'6', '&':'7', '*':'8', '(':'9', ')':'0', '_':'-', '+':'=', '{':'[', '}':']', '|':'\\', ':':';', '"':"'", '<':',', '>':'.', '?':'/' }

export function TypingKeyboard({ nextKey, hasError = false, layout = 'qwerty' }: { nextKey: string | undefined; hasError?: boolean; layout?: KeyboardLayoutId }) {
  const currentLayout = layoutFor(layout)
  const rows = currentLayout.rows
  const character = hasError ? undefined : nextKey
  const key = character ? (shifted[character] || character.toLowerCase()) : undefined
  const needsShift = character ? Boolean(shifted[character]) || (/[A-Z]/.test(character)) : false
  const name = character ? describeLessonCharacter(character) : 'none'
  const keyLabel = needsShift ? (key || '').toUpperCase() : (name === character ? name.toUpperCase() : name)
  const finger = character === '\n' ? 'press Enter' : character === '\t' ? 'press Tab' : fingerForKey(key || 'none', layout)
  const hint = hasError ? 'Backspace to correct the highlighted mistake' : character ? `${needsShift ? 'Shift + ' : ''}${keyLabel}: ${finger}` : 'Exercise complete!'
  return <div className="typing-keyboard" aria-label={hasError ? 'Correct the highlighted mistake before continuing' : `Next key: ${name}`}>
    <motion.div key={hint} className={`finger-hint ${hasError ? 'is-error' : ''}`} initial={{ opacity: 0, y: 6, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={SPRING.snappy}>↑ &nbsp;{hint}</motion.div>
    <p className="keyboard-guide-caption">Keyboard guide · {currentLayout.name} · use your keyboard to type</p>
    <div className="keyboard-rows" aria-hidden="true">{rows.map((row, i) => <div className={`keyboard-row keyboard-row-${i}`} key={row}>{[...row].map(char => <span className={`keyboard-key ${currentLayout.homeKeys.includes(char) ? 'home-key' : ''} ${key === char ? 'active-key' : ''}`} key={char}>{char}</span>)}</div>)}<div className={`keyboard-space ${key === ' ' ? 'active-key' : ''}`}>SPACE</div></div>
  </div>
}
