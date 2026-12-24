import { useEffect, useRef, useState } from 'react'
import { Mascot } from '../Mascot'
import { ROUNDS_PER_LEVEL } from './rounds'
import './BreakMenu.css'

type BreakProps = {
  round: number
  resume: () => void
  leave: () => boolean
  discard: () => boolean
}

export function BreakMenu({ round, resume, leave, discard }: BreakProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  function cancel() {
    if (confirm) setConfirm(false)
    else resume()
  }

  return <dialog ref={ref} className="run-card" aria-labelledby="break-title"
    onCancel={e => { e.preventDefault(); cancel() }}>
    <Mascot mood="encourage"/>
    <small>Round {round + 1} of {ROUNDS_PER_LEVEL}</small>
    <h1 id="break-title">{confirm ? 'Discard this run?' : 'Lesson paused'}</h1>
    {confirm
      ? <p>You’ll lose this attempt{round > 0 && ` and ${round} passed ${round === 1 ? 'round' : 'rounds'}`}. Your previous lesson scores stay safe.</p>
      : <p>Resume right here, or save on this device and restart round {round + 1} when you return.</p>}
    {error && <p role="alert">{error}</p>}
    <button className="run-primary" onClick={cancel}>{confirm ? 'Keep practicing' : 'Resume lesson'}</button>
    {!confirm && <button onClick={() => {
      if (!leave()) setError('Couldn’t save on this device. Stay here to keep your progress.')
    }}>Save &amp; leave</button>}
    <button className="run-discard" onClick={() => {
      if (!confirm) { setConfirm(true); ref.current?.querySelector('button')?.focus() }
      else if (!discard()) setError('Couldn’t remove the saved round. Check browser storage.')
    }}>{confirm ? 'Yes, discard run' : 'Discard run'}</button>
  </dialog>
}
