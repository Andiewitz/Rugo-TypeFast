import { useLayoutEffect, useRef } from 'react'
import { motion } from 'motion/react'
import { SPRING } from '../../motion/tokens'
import { describeLessonCharacter } from './characters'
import { fingerForKey, layoutFor, type KeyboardLayoutId } from '../../keyboardLayouts.ts'

const shifted: Record<string, string> = { '~':'`', '!':'1', '@':'2', '#':'3', '$':'4', '%':'5', '^':'6', '&':'7', '*':'8', '(':'9', ')':'0', '_':'-', '+':'=', '{':'[', '}':']', '|':'\\', ':':';', '"':"'", '<':',', '>':'.', '?':'/' }

export function TypingKeyboard({ input, nextKey, hasError = false, layout = 'qwerty' }: { input: string; nextKey: string | undefined; hasError?: boolean; layout?: KeyboardLayoutId }) {
  const keyboard = useRef<HTMLDivElement>(null)
  const previous = useRef(input)
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = input
    if (!input.startsWith(before) || input.length !== before.length + 1 ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const last = input.at(-1)!
    const key = shifted[last] || last.toLowerCase()
    const keys = keyboard.current?.querySelectorAll<HTMLElement>('[data-key]')
    const cap = keys && Array.from(keys).find(node => node.dataset.key === key)
    if (!cap?.animate) return
    // A double letter should depress the same key twice, without remounting
    // the keyboard or waiting for a CSS class to change.
    cap.getAnimations().find(a => a.id === 'keystroke')?.cancel()
    cap.animate([
      { translate: '0 3px', scale: '.9', backgroundColor: hasError ? '#ffa9ac' : '#50e4b6',
        borderColor: hasError ? '#ec6c79' : '#11ac83', color: '#202043', easing: 'ease-out' },
      { translate: '0 -2px', scale: '1.06', offset: .57, easing: 'ease-in-out' },
      { translate: '0 0', scale: '1' },
    ], { id: 'keystroke', duration: 245 })
  }, [input, hasError])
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
    <div ref={keyboard} className="keyboard-rows" aria-hidden="true">
      {rows.map((row, i) => <div className={`keyboard-row keyboard-row-${i}`} key={row}>
        {[...row].map(char => <span key={char} data-key={char}
          className={`keyboard-key ${currentLayout.homeKeys.includes(char) ? 'home-key' : ''} ${key === char ? 'active-key' : ''}`}>
          {char}
        </span>)}
      </div>)}
      <div data-key=" " className={`keyboard-space ${key === ' ' ? 'active-key' : ''}`}>SPACE</div>
    </div>
  </div>
}
