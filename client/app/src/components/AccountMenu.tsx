import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { AuthDialog } from './AuthDialog'
import './AccountMenu.css'

export function AccountMenu({ onOpenProfile }: { onOpenProfile: () => void }) {
  const { status, user, signOut } = useAuth()
  const [dialog, setDialog] = useState<'signin' | 'signup' | null>(null)
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (status === 'loading') {
    return <div className="account-menu"><span className="account-loading" aria-hidden="true" /></div>
  }

  if (status === 'signed-out' || !user) {
    return (
      <div className="account-menu">
        <button type="button" className="account-link" onClick={() => setDialog('signin')}>Log in</button>
        <button type="button" className="account-primary" onClick={() => setDialog('signup')}>Sign up</button>
        {dialog && <AuthDialog mode={dialog} onClose={() => setDialog(null)} />}
      </div>
    )
  }

  const initial = (user.displayName || user.email).trim().charAt(0).toUpperCase() || '?'

  return (
    <div className="account-menu" ref={menuRef}>
      <button
        type="button"
        className="account-chip"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="account-avatar" aria-hidden="true">{initial}</span>
        <span className="account-name">{user.displayName || user.email}</span>
      </button>

      {open && (
        <div className="account-dropdown" role="menu">
          <div className="account-identity">
            <strong>{user.displayName || user.email.split('@')[0]}</strong>
            <span>{user.email}</span>
          </div>
          <button
            type="button"
            role="menuitem"
            className="account-item"
            onClick={() => { setOpen(false); onOpenProfile() }}
          >
            Profile
          </button>
          <button type="button" role="menuitem" className="account-item danger" onClick={() => { setOpen(false); signOut() }}>
            Log out
          </button>
        </div>
      )}
    </div>
  )
}
