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
  Dai: {
    species: 'Deinocheirus',
    bio: 'I grow daisies between lessons. Remind me to give you a very gentle high five.',
    greeting: 'A little practice grows into a lot!',
  },
  Pachi: {
    species: 'Pachycephalosaurus',
    bio: 'I love a puzzle. Give me two keys you keep mixing up and let’s crack it.',
    greeting: 'Let’s crack this one together!',
  },
  Galileo: {
    species: 'Gallimimus',
    bio: 'My feet are the fastest in the valley. My fingers are still catching up.',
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
