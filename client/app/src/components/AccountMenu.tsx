import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useAuth } from '../auth/AuthProvider'
import './AccountMenu.css'

const spring = { type: 'spring', stiffness: 320, damping: 22 } as const

export function AccountMenu({ onOpenProfile }: { onOpenProfile: () => void }) {
  const { status, user, signOut, openAuthPrompt } = useAuth()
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
      <motion.div className="account-menu" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .25, ease: 'easeOut' }}>
        <motion.button type="button" className="account-link" onClick={() => openAuthPrompt('signin')} whileHover={{ y: -1 }} whileTap={{ scale: .96 }} transition={spring}>Log in</motion.button>
        <motion.button type="button" className="account-primary" onClick={() => openAuthPrompt('signup')} whileHover={{ y: -1, scale: 1.02 }} whileTap={{ scale: .96 }} transition={spring}>Sign up</motion.button>
      </motion.div>
    )
  }

  const initial = (user.displayName || user.email).trim().charAt(0).toUpperCase() || '?'

  return (
    <motion.div className="account-menu" ref={menuRef} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .25, ease: 'easeOut' }}>
      <motion.button
        type="button"
        className="account-chip"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        whileHover={{ y: -1 }}
        whileTap={{ scale: .97 }}
        transition={spring}
      >
        <motion.span className="account-avatar" aria-hidden="true" initial={{ scale: .5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring}>{initial}</motion.span>
        <span className="account-name">{user.displayName || user.email}</span>
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            className="account-dropdown"
            role="menu"
            initial={{ opacity: 0, y: -8, scale: .97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: .97 }}
            transition={{ duration: .16, ease: 'easeOut' }}
          >
            <div className="account-identity">
              <strong>{user.displayName || user.email.split('@')[0]}</strong>
              <span>{user.email}</span>
            </div>
            <motion.button
              type="button"
              role="menuitem"
              className="account-item"
              whileHover={{ x: 3 }}
              whileTap={{ scale: .98 }}
              onClick={() => { setOpen(false); onOpenProfile() }}
            >
              Profile
            </motion.button>
            <motion.button type="button" role="menuitem" className="account-item danger" whileHover={{ x: 3 }} whileTap={{ scale: .98 }} onClick={() => { setOpen(false); signOut() }}>
              Log out
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
