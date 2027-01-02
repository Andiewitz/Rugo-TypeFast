import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSound } from '../../sound/SoundProvider'
import { Icon } from '../Icon'
import { Mascot, type Character } from '../Mascot'
import { cast, names } from './cast'
import { useCoach } from './selection'
import { Valley } from './Valley'
import './CoachPicker.css'

export function CoachPicker() {
  const { current, choose } = useCoach()
  const { play } = useSound()
  const trigger = useRef<HTMLButtonElement>(null)
  const ref = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [preview, setPreview] = useState<Character | null>(null)
  const open = preview !== null

  useLayoutEffect(() => {
    if (!open) return
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true })
    return () => dialog.close()
  }, [open])

  function dismiss(saved?: Character) {
    play(saved && saved !== current ? { kind: 'join', coach: saved } : 'close')
    if (saved) choose(saved)
    ref.current?.close()
    setPreview(null)
    trigger.current?.focus({ preventScroll: true })
  }

  return <>
    <button ref={trigger} className="crew-trigger" type="button" data-own-sound aria-haspopup="dialog"
      aria-label={`Choose your coach, currently ${current}`} onClick={() => {
        play({ kind: 'greet', coach: current })
        setPreview(current)
      }}>
      <span aria-hidden="true">
        <Mascot character="Dai" small/><Mascot character="Sauria" small/><Mascot character="Galileo" small/>
      </span>
      Coaches
    </button>
    {open && createPortal(
      <dialog className="crew-picker" ref={ref} aria-labelledby={title}
        onCancel={event => { event.preventDefault(); dismiss() }}
        onClick={event => { if (event.target === event.currentTarget) dismiss() }}>
        <form data-own-sound onSubmit={event => {
          event.preventDefault()
          dismiss(preview)
        }}>
          <header>
            <h2 id={title}>Choose your coach</h2>
            <button type="button" aria-label="Close coach picker" onClick={() => dismiss()}>
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round"/>
              </svg>
            </button>
          </header>
          <div className="crew-stage" data-coach={preview}>
            <Valley/>
            <div className="crew-spotlight" key={preview}>
              <Mascot character={preview} mood="happy"/>
            </div>
            <div className="crew-story" aria-live="polite" aria-atomic="true">
              <h3>{preview}</h3>
              <strong>{cast[preview].species}</strong>
              <p>“{cast[preview].bio}”</p>
            </div>
          </div>
          <div className="crew-lineup" role="radiogroup" aria-label="Preview a coach">
            {names.map(name => <label key={name} data-coach={name}>
              <input type="radio" name="coach" value={name} checked={preview === name}
                aria-label={name} aria-describedby={title + name}
                onClick={() => { if (preview === name) play({ kind: 'greet', coach: name }) }}
                onChange={() => { setPreview(name); play({ kind: 'greet', coach: name }) }}/>
              <span className="crew-portrait">
                <Mascot character={name} small/>
                {preview === name && <i aria-hidden="true"><Icon name="check" size={16}/></i>}
              </span>
              {name}
              <span id={title + name} className="screen-reader-only">{cast[name].species}</span>
            </label>)}
          </div>
          <button type="submit" className="crew-choose">
            {preview === current ? 'Keep ' + current : 'Learn with ' + preview}
          </button>
        </form>
      </dialog>, document.body
    )}
  </>
}
