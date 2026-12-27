import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useAuth } from '../auth/AuthProvider'
import { DUR, EASE, SPRING, listItemVariants, listVariants } from '../motion/tokens'
import { Skeleton } from './Skeleton'
import './AccountMenu.css'

export function AccountMenu({ onOpenProfile }: { onOpenProfile: () => void }) {
  const { status, user, signOut, openAuthPrompt } = useAuth()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (status === 'loading') {
    return <div className="account-menu">
      <div className="account-skeleton" role="status" aria-label="Loading your account">
        <Skeleton width={30} height={30} circle/>
        <span className="account-skeleton-lines"><Skeleton width={84} height={11}/><Skeleton width={54} height={9}/></span>
      </div>
    </div>
  }

  const signedIn = status === 'signed-in' && Boolean(user)
  const initial = user ? (user.displayName || user.email).trim().charAt(0).toUpperCase() || '?' : '?'

  return (
    <div className="account-menu" ref={menuRef}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      onKeyDown={event => {
        if (!signedIn || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
        event.preventDefault()
        const down = event.key === 'ArrowDown'
        setOpen(true)
        requestAnimationFrame(() => {
          const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])
          if (!items.length) return
          const index = items.findIndex(item => item === document.activeElement)
          const next = index < 0 ? (down ? 0 : -1) : index + (down ? 1 : -1)
          items.at(next % items.length)?.focus()
        })
      }}>
      <AnimatePresence mode="wait" initial={false}>
        {!signedIn ? (
          <motion.div
            key="guest"
            className="account-guest"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: DUR.quick, ease: EASE }}
          >
            <motion.button type="button" className="account-link" onClick={() => openAuthPrompt('signin')} whileHover={{ y: -1 }} whileTap={{ scale: .96 }} transition={SPRING.snappy}>Log in</motion.button>
            <motion.button type="button" className="account-primary" onClick={() => openAuthPrompt('signup')} whileHover={{ y: -1, scale: 1.02 }} whileTap={{ scale: .96 }} transition={SPRING.snappy}>Sign up</motion.button>
          </motion.div>
        ) : (
          <motion.div
            key="member"
            className="account-member"
            initial={{ opacity: 0, scale: .94 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: .94 }}
            transition={SPRING.snappy}
          >
            <motion.button
              type="button"
              ref={trigger}
              className="account-chip"
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
              whileHover={{ y: -1 }}
              whileTap={{ scale: .97 }}
              transition={SPRING.snappy}
            >
              <motion.span className="account-avatar" aria-hidden="true" initial={{ scale: .4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={SPRING.bouncy}>{initial}</motion.span>
              <span className="account-name">{user?.displayName || user?.email}</span>
              <span className="account-chevron" aria-hidden="true"/>
            </motion.button>

            <AnimatePresence>
              {open && (
                <motion.div
                  className="account-dropdown"
                  role="menu"
                  initial={{ opacity: 0, y: -10, scale: .82 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: .93, transition: { duration: DUR.instant } }}
                  transition={{ ...SPRING.bouncy, opacity: { duration: DUR.instant } }}
                >
                  <motion.div className="account-dropdown-items" variants={listVariants} initial="hidden" animate="show">
                    <motion.div className="account-identity" variants={listItemVariants}>
                      <strong>{user?.displayName || user?.email.split('@')[0]}</strong>
                      <span>{user?.email}</span>
                    </motion.div>
                    <motion.button type="button" role="menuitem" className="account-item" variants={listItemVariants} whileHover={{ x: 3 }} whileTap={{ scale: .98 }} onClick={() => { setOpen(false); onOpenProfile() }}>
                      Profile
                    </motion.button>
                    <motion.button type="button" role="menuitem" className="account-item danger" variants={listItemVariants} whileHover={{ x: 3 }} whileTap={{ scale: .98 }} onClick={() => { setOpen(false); signOut() }}>
                      Log out
                    </motion.button>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
