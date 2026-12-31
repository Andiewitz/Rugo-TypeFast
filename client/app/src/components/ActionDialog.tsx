import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useSound } from '../sound/SoundProvider'
import { Coach } from './coach/Coach'
import './ActionDialog.css'

type Props = {
  open: boolean
  title: string
  context?: string
  message: string
  warning?: boolean
  cancelLabel: string
  onCancel: () => void
  children: ReactNode
}

export function ActionDialog({ open, title, context, message, warning, cancelLabel, onCancel, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const safeAction = useRef<HTMLButtonElement>(null)
  const id = useId()
  const { play } = useSound()
  const previous = useRef('')
  useLayoutEffect(() => {
    const current = open ? title : ''
    if (previous.current !== current) play(open ? 'open' : 'close')
    previous.current = current
  }, [open, title, play])

  useLayoutEffect(() => {
    if (!open) return
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [open])

  // Never leave focus on a destructive action when its meaning changes.
  useLayoutEffect(() => {
    if (open) safeAction.current?.focus({ preventScroll: true })
  }, [open, title])

  return <dialog ref={ref} className="run-card" aria-labelledby={id} aria-describedby={id + '-message'}
    onCancel={event => { event.preventDefault(); onCancel() }}>
    <div className="dialog-story" key={title} data-warning={warning}>
      <div className="dialog-rugo" aria-hidden="true">
        <Coach mood={warning ? 'curious' : 'encourage'}/>
        <span>{warning ? '?' : <svg viewBox="0 0 24 24" width="23" height="23">
          <path d="M8 5v14M16 5v14" stroke="currentColor" strokeWidth="5" strokeLinecap="round"/>
        </svg>}</span>
      </div>
      {context && <small>{context}</small>}
      <h1 id={id}>{title}</h1>
      <p id={id + '-message'}>{message}</p>
    </div>
    <button data-own-sound ref={safeAction} className="run-primary" onClick={onCancel}>{cancelLabel}</button>
    {children}
  </dialog>
}
