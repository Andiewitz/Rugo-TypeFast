import { displayLessonCharacter } from './characters'

// Only the newest character animates, so a long exercise never repaints its
// whole text on each keystroke.
export function LessonText({ text, input }: { text: string; input: string }) {
  return <div className="lesson-text" aria-hidden="true">{[...text].map((char, i) => {
    const newest = i === input.length - 1
    const className = i < input.length
      ? `${char === input[i] ? 'typed-correct' : 'typed-error'}${newest ? (char === input[i] ? ' just-typed' : ' just-mistyped') : ''}`
      : i === input.length ? 'typing-cursor' : ''
    const pop = newest && char.trim() !== ''
    return <span key={i} className={className}>{pop ? <i className="char-pop">{displayLessonCharacter(char)}</i> : displayLessonCharacter(char)}</span>
  })}</div>
}
