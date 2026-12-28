import { useState } from 'react'
import { ActionDialog } from '../ActionDialog'
import { ROUNDS_PER_LEVEL } from './rounds'
import './BreakMenu.css'

type BreakProps = {
  paused: boolean
  round: number
  resume: () => void
  leave: () => boolean
  discard: () => boolean
}

export function BreakMenu({ paused, round, resume, leave, discard }: BreakProps) {
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')

  function cancel() {
    setError('')
    if (confirm) setConfirm(false)
    else resume()
  }

  return <ActionDialog open={paused} warning={confirm} onCancel={cancel}
    context={`Round ${round + 1} of ${ROUNDS_PER_LEVEL}`}
    title={confirm ? 'Discard this run?' : 'Lesson paused'}
    message={confirm
      ? `You’ll lose this attempt${round > 0 ? ` and ${round} passed ${round === 1 ? 'round' : 'rounds'}` : ''}. Your previous lesson scores stay safe.`
      : `Resume here to keep typing. Save & leave keeps passed rounds on this device. Round ${round + 1} will restart.`}
    cancelLabel={confirm ? 'Keep practicing' : 'Resume lesson'}>
    {error && <p role="alert">{error}</p>}
    <div className="run-save" inert={confirm}>
      <div><button onClick={() => {
        if (!leave()) setError('Couldn’t save on this device. Stay here to keep your progress.')
      }}>Save &amp; leave</button></div>
    </div>
    <button data-own-sound={!confirm || undefined} className="run-discard" onClick={() => {
      if (!confirm) { setError(''); setConfirm(true) }
      else if (!discard()) setError('Couldn’t remove the saved round. Check browser storage.')
    }}>{confirm ? 'Yes, discard run' : 'Discard run'}</button>
  </ActionDialog>
}
