export type KeyboardLayoutId = 'qwerty' | 'dvorak' | 'colemak'

export type KeyboardLayout = {
  id: KeyboardLayoutId
  name: string
  rows: string[]
  homeKeys: string
  description: string
}

export const KEYBOARD_LAYOUT_KEY = 'rugo-keyboard-layout-v1'

const FINGERS_BY_ROW: string[][] = [
  ['left pinky', 'left pinky', 'left ring finger', 'left middle finger', 'left index finger', 'left index finger', 'right index finger', 'right index finger', 'right middle finger', 'right ring finger', 'right pinky', 'right pinky', 'right pinky'],
  ['left pinky', 'left ring finger', 'left middle finger', 'left index finger', 'left index finger', 'left index finger', 'right index finger', 'right index finger', 'right middle finger', 'right ring finger', 'right pinky', 'right pinky', 'right pinky'],
  ['left pinky', 'left ring finger', 'left middle finger', 'left index finger', 'left index finger', 'left index finger', 'right index finger', 'right index finger', 'right middle finger', 'right ring finger', 'right pinky'],
  ['left pinky', 'left ring finger', 'left middle finger', 'left index finger', 'left index finger', 'left index finger', 'right index finger', 'right index finger', 'right middle finger', 'right ring finger'],
]

export const KEYBOARD_LAYOUTS: Record<KeyboardLayoutId, KeyboardLayout> = {
  qwerty: {
    id: 'qwerty',
    name: 'QWERTY',
    rows: ['`1234567890-=', 'qwertyuiop[]\\', "asdfghjkl;'", 'zxcvbnm,./'],
    homeKeys: 'asdfjkl;',
    description: 'The standard US keyboard layout.',
  },
  dvorak: {
    id: 'dvorak',
    name: 'Dvorak',
    rows: ['`1234567890[]', "',.pyfgcrl/=", 'aoeuidhtns-\\', ';qjkxbmwvz'],
    homeKeys: 'aoeuidhtns-',
    description: 'Home row vowels and punctuation placed for less finger travel.',
  },
  colemak: {
    id: 'colemak',
    name: 'Colemak',
    rows: ['`1234567890-=', 'qwfpgjluy;[]\\', "arstdhneio'", 'zxcvbkm,./'],
    homeKeys: 'arstdhneio',
    description: 'A modern layout that keeps most QWERTY shortcuts in place.',
  },
}

export const KEYBOARD_LAYOUT_IDS: KeyboardLayoutId[] = ['qwerty', 'dvorak', 'colemak']

export function layoutFor(id: KeyboardLayoutId): KeyboardLayout {
  return KEYBOARD_LAYOUTS[id] ?? KEYBOARD_LAYOUTS.qwerty
}

function validId(value: unknown): value is KeyboardLayoutId {
  return value === 'qwerty' || value === 'dvorak' || value === 'colemak'
}

export function readKeyboardLayout(storage: { getItem: (key: string) => string | null } | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined): KeyboardLayoutId {
  if (!storage) return 'qwerty'
  try {
    const value = storage.getItem(KEYBOARD_LAYOUT_KEY)
    return validId(value) ? value : 'qwerty'
  } catch {
    return 'qwerty'
  }
}

export function writeKeyboardLayout(id: KeyboardLayoutId, storage: { setItem: (key: string, value: string) => void } | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined): boolean {
  if (!storage || !validId(id)) return false
  try {
    storage.setItem(KEYBOARD_LAYOUT_KEY, id)
    return true
  } catch {
    return false
  }
}

/** Finger hint for a base key on the chosen layout. */
export function fingerForKey(key: string, id: KeyboardLayoutId = 'qwerty'): string {
  if (key === ' ') return 'thumb'
  const lower = key.toLowerCase()
  const layout = layoutFor(id)
  for (let rowIndex = 0; rowIndex < layout.rows.length; rowIndex++) {
    const column = layout.rows[rowIndex].indexOf(lower)
    if (column >= 0) return FINGERS_BY_ROW[rowIndex]?.[column] ?? 'home row'
  }
  return 'find the next key'
}
