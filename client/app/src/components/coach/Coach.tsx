import { useContext, useMemo, useState, type ReactNode } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { Mascot, type Character } from '../Mascot'
import type { DinoProps } from '../mascot/expressions'
import { readCoach } from './cast'
import { CoachSelection } from './selection'

export function CoachProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const key = user?.id ? 'rugo-coach-v1:' + user.id : 'rugo-coach-v1'
  // Keep the page mounted through sign-in. Scope in-memory choices too,
  // including when the browser refuses access to device storage.
  const [choices, setChoices] = useState<Record<string, Character>>({})
  const selection = useMemo(() => ({
    current: choices[key] ?? readCoach(key),
    choose(coach: Character) {
      setChoices(previous => ({ ...previous, [key]: coach }))
      try { localStorage.setItem(key, coach) } catch { /* Session only. */ }
    },
  }), [key, choices])
  return <CoachSelection value={selection}>{children}</CoachSelection>
}

// Standalone public profile loaders have no account or local preferences.
export function Coach(props: Partial<DinoProps>) {
  const selection = useContext(CoachSelection)
  return <Mascot character={selection?.current} {...props}/>
}
