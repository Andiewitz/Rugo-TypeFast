import type { Character } from '../Mascot'

export const cast = {
  Rugo: {
    species: 'Rugops',
    bio: 'I taught Sauria to type. She’s still teaching me to dance.',
    greeting: 'Scarf on. Let’s roll!',
  },
  Sauria: {
    species: 'Saurophaganax',
    bio: 'Rugo says he can’t dance. Wait till you see his victory move.',
    greeting: 'You type. I’ll do the dancing!',
  },
} satisfies Record<Character, { species: string; bio: string; greeting: string }>

export const names = Object.keys(cast) as Character[]

export function readCoach(key: string): Character {
  try {
    const saved = localStorage.getItem(key)
    return names.find(name => name === saved) ?? 'Rugo'
  } catch {
    return 'Rugo'
  }
}
