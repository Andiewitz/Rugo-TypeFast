import type { Character } from '../Mascot'

export const cast = {
  Rugo: {
    species: 'Rugops',
    bio: 'He ties his lucky scarf, cracks his knuckles and never looks down at the keys.',
    greeting: 'Scarf on. Let’s roll!',
  },
  Dai: {
    species: 'Deinocheirus',
    bio: 'She grows daisies between lessons. Those long claws give surprisingly gentle high fives.',
    greeting: 'A little practice grows into a lot!',
  },
  Sauria: {
    species: 'Saurophaganax',
    bio: 'She choreographs a victory dance for every new word. Even the two-letter ones.',
    greeting: 'You type. I’ll do the dancing!',
  },
  Pachi: {
    species: 'Pachycephalosaurus',
    bio: 'A puzzle lover with a very hard head and a soft spot for tricky letter pairs.',
    greeting: 'Let’s crack this one together!',
  },
  Galileo: {
    species: 'Gallimimus',
    bio: 'The fastest feet in the valley. Now training ten fingers to catch up.',
    greeting: 'Ready, steady… home row!',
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
