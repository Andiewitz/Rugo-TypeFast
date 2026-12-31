import { createContext, useContext } from 'react'
import type { Character } from '../Mascot'

type Selection = { current: Character; choose: (coach: Character) => void }

export const CoachSelection = createContext<Selection | null>(null)

export function useCoach() {
  const selection = useContext(CoachSelection)
  if (!selection) throw new Error('Coach selection requires CoachProvider')
  return selection
}
