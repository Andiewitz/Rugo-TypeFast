import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { scoreWords } from '../sprintScoring'

// Keep the target still while typing. Only move a whole line when the caret
// reaches the third row, leaving a line of context on either side.
export function SprintTrack({ targets, score, input, change, field }: {
  targets: string[]; score: ReturnType<typeof scoreWords>; input: string
  change: (value: string) => void; field: RefObject<HTMLTextAreaElement | null>
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const [focused, setFocused] = useState(true)
  const [composition, setComposition] = useState<string | null>(null)
  const [selection, setSelection] = useState(input.length)
  const caret = selection >= input.length ? score : scoreWords(targets, input.slice(0, selection))
  const {cursor, offset} = caret
  const end = cursor + 48
  const current = targets[cursor]
  const recent = score.words.at(-1)?.edits ? score.words.at(-1) : score.words.at(-2)
  const wrong = recent?.edits ? recent : null
  const states = new Map(score.words.map(word => [word.index, word]))
  useLayoutEffect(() => {
    const box = viewport.current!
    function position() {
      const mark = box.querySelector('mark')
      if (!mark) return
      const height = parseFloat(getComputedStyle(box).lineHeight)
      const y = mark.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
      box.scrollTop = Math.max(0, Math.floor(y / height) - 1) * height
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(box)
    return () => observer.disconnect()
  }, [cursor, offset])

  function update(el: HTMLTextAreaElement) {
    setSelection(el.selectionEnd)
    change(el.value)
  }

  return <>
    <div className="pace-field">
      <div ref={viewport} className="pace-lines" aria-hidden="true">
        {targets.slice(0, end).map((word, i) => {
          const state = states.get(i)
          const status = state?.edits ? 'miss' : i < score.cursor ? 'hit' : ''
          const at = Math.min(offset, word.length)
          return <span key={i} className={status}>{i === cursor
            ? <><span className={status || 'hit'}>{word.slice(0, at)}</span><mark>{word[at] ?? ' '}</mark>{word.slice(at + 1)}{at < word.length && ' '}</>
            : word + ' '}</span>
        })}
      </div>
      <label className="screen-reader-only" htmlFor="sprint-input">Type the sprint passage</label>
      <p className="screen-reader-only" id="pace-target">{targets.slice(cursor, cursor + 18).join(' ')}</p>
      <textarea id="sprint-input" autoFocus ref={field} value={composition ?? input}
        aria-describedby="pace-target" spellCheck={false} autoCorrect="off" autoComplete="off" autoCapitalize="off"
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onPointerDown={e => { e.preventDefault(); field.current?.focus() }}
        onSelect={e => setSelection(e.currentTarget.selectionEnd)}
        onCompositionStart={() => setComposition(input)}
        onCompositionEnd={e => { setComposition(null); update(e.currentTarget) }}
        onChange={e => composition === null ? update(e.currentTarget) : setComposition(e.currentTarget.value)}
        onPaste={e => e.preventDefault()} onDrop={e => e.preventDefault()}/>
    </div>
    <p className="pace-hint">
      {!focused ? <button onClick={() => field.current?.focus()}>Tap to continue typing</button>
        : composition !== null ? composition.slice(-24)
        : wrong ? <span className="pace-correction">You typed “{wrong.typed.slice(0, 20)}” for “{wrong.target}”. Backspace or keep going.</span>
        : !input ? 'Start typing to begin. The clock keeps running if you switch tabs.'
        : score.extraSpace ? 'Extra space detected. Keep going or use Backspace.'
        : offset >= current.length ? 'Space to move to the next word' : 'Backspace to fix a word, or keep typing.'}
    </p>
  </>
}
