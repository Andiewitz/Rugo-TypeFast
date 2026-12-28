import { Mascot } from './Mascot'
import { LessonText } from './lesson/LessonText'
import { useTypingLesson } from './lesson/useTypingLesson'
import { alignCaret } from './lesson/edits'

const sample = 'fj jf'
const noCredit = () => undefined

export function GuidedSample({ next }: { next: () => void }) {
  const { input, change, mistakeCount, done } = useTypingLesson(sample, 0, Infinity, false, true, noCredit)
  const wrong = !sample.startsWith(input)
  const letter = sample[input.length]
  return <>
    <Mascot mood={done ? 'celebrate' : wrong ? 'encourage' : 'curious'}/>
    <h1>{done ? 'You typed your first line!' : 'Try a practice round'}</h1>
    <p role="status">{done ? mistakeCount ? 'You caught the slip and fixed it. That’s how lessons work.' : 'Both hands and a space. All five keys matched!'
      : wrong ? 'Press Backspace to fix the highlighted key.' : letter === ' ' ? 'Press Space with your thumb.'
      : 'Press ' + letter.toUpperCase() + ' with your ' + (letter === 'f' ? 'left' : 'right') + ' index finger.'}</p>
    <div className="lesson-exercise guide-example">
      <LessonText text={sample} input={input}/>
      {!done && <textarea autoFocus aria-label="Practice line: fj space jf" className="lesson-typing-input"
        value={input} spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off"
        onSelect={e => alignCaret(e.currentTarget)} onChange={e => change(e.currentTarget.value)}
        onPaste={e => e.preventDefault()} onDrop={e => e.preventDefault()}/>}
    </div>
    {done ? <button autoFocus className="guide-cta" onClick={next}>Choose my goal</button> : <>
      <p className="guide-reason">Untimed sample · No score or account needed</p>
      <button className="guide-link" onClick={next}>Skip this sample</button>
    </>}
  </>
}
