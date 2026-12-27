import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Mascot } from './Mascot'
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
      <Mascot mood={warning ? 'curious' : 'encourage'}/>
      {context && <small>{context}</small>}
      <h1 id={id}>{title}</h1>
      <p id={id + '-message'}>{message}</p>
    </div>
    <button ref={safeAction} className="run-primary" onClick={onCancel}>{cancelLabel}</button>
    {children}
  </dialog>
}
