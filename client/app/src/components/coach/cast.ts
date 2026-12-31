import type { Character } from '../Mascot'

export const cast = {
  Rugo: {
    species: 'Rugops',
    bio: 'He ties his lucky scarf, cracks his knuckles and never looks down at the keys.',
    greeting: 'Scarf on. Let’s roll!',
  },
  Sauria: {
    species: 'Saurophaganax',
    bio: 'She choreographs a victory dance for every new word. Even the two-letter ones.',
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
