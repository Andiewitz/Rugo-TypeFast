import { useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { publicProfileURL } from '../publicProfile'
import { Mascot } from './Mascot'
import { Meadow } from './Meadow'

type Identity = { handle: string; display_name: string; avatar_url: string }

export function ProfileHeader({ person, status, actions, children }: {
  person: Identity; status?: ReactNode; actions: ReactNode; children?: ReactNode
}) {
  const [broken, setBroken] = useState('')
  return <header className="identity-card">
    <div className="identity-cover" aria-hidden="true">
      <Meadow/>
      <div className="identity-sun"/>
      <Mascot mood="happy"/>
      <span>✦</span><span>✦</span><span>✦</span>
    </div>
    <div className="identity-main">
      <div className="identity-avatar" aria-hidden="true">
        {person.avatar_url && person.avatar_url !== broken
          ? <img src={person.avatar_url} alt="" referrerPolicy="no-referrer" onError={() => setBroken(person.avatar_url)}/>
          : [...person.display_name.trim()][0]?.toUpperCase() || 'R'}
      </div>
      <div className="identity-row">
        <div className="identity-name">
          <h1>{person.display_name}</h1>
          <p>@{person.handle}</p>
          {status}
        </div>
        <div className="identity-actions">{actions}</div>
      </div>
      {children}
    </div>
  </header>
}

export function ShareProfile({ handle, visitor = false }: { handle: string; visitor?: boolean }) {
  const url = publicProfileURL(handle, window.location.origin)
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle')
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setState('copied')
    } catch {
      setState('manual')
    }
  }
  return <>
    <button className="identity-button" type="button" aria-live="polite" onClick={copy}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={state} initial={{ y: 4, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
          exit={{ y: -4, opacity: 0 }} transition={{ duration: .14, ease: 'easeInOut' }}>
          {state === 'copied' ? '✓ Link copied' : visitor ? 'Copy profile link' : 'Share link'}
        </motion.span>
      </AnimatePresence>
    </button>
    {state === 'manual' && <label className="identity-copy">Copy your link
      <input autoFocus readOnly value={url} onFocus={event => event.currentTarget.select()}/>
    </label>}
  </>
}
