// One place for every timing value so the whole app moves at the same rhythm.

export const DUR = {
  instant: 0.12,
  quick: 0.18,
  base: 0.28,
  slow: 0.45,
} as const

/** Fast out, soft landing. Used for anything that enters the screen. */
export const EASE = [0.23, 1, 0.32, 1] as const

export const SPRING = {
  /** Small UI responses: presses, hovers, counters. */
  snappy: { type: 'spring', stiffness: 420, damping: 30 },
  /** Playful overshoot: stars, badges, combo pops. */
  bouncy: { type: 'spring', stiffness: 380, damping: 18 },
  /** Gliding elements: the nav pill, list reordering. */
  soft: { type: 'spring', stiffness: 220, damping: 26 },
} as const

export const pageVariants = {
  enter: (direction: number) => ({ opacity: 0, x: direction * 20 }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: direction * -14 }),
}

export const listVariants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.03, delayChildren: 0.02 } },
}

export const listItemVariants = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: { duration: DUR.quick, ease: EASE } },
}
