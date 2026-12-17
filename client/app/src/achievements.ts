export type AchievementIcon = 'star' | 'bolt' | 'fire' | 'target' | 'trophy' | 'keyboard' | 'shield'

export type Achievement = {
  id: string
  title: string
  detail: string
  icon: AchievementIcon
  earned: boolean
  value: number
  target: number
  percent: number
  progressLabel: string
}

export type AchievementInput = {
  lessons: number
  completed: number
  bestWpm: number
  xp: number
  streak: number
}

type Definition = {
  id: string
  title: string
  detail: string
  icon: AchievementIcon
  target: number
  unit: string
  value: (input: AchievementInput) => number
}

function safe(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0
}

const DEFINITIONS: Definition[] = [
  { id: 'first-lesson', title: 'First step', detail: 'Finish your first lesson', icon: 'star', target: 1, unit: 'lesson', value: input => input.lessons },
  { id: 'five-lessons', title: 'Warming up', detail: 'Finish 5 lessons', icon: 'bolt', target: 5, unit: 'lessons', value: input => input.lessons },
  { id: 'twenty-five-lessons', title: 'Committed', detail: 'Finish 25 lessons', icon: 'keyboard', target: 25, unit: 'lessons', value: input => input.lessons },
  { id: 'hundred-lessons', title: 'Century', detail: 'Finish 100 lessons', icon: 'trophy', target: 100, unit: 'lessons', value: input => input.lessons },
  { id: 'ten-levels', title: 'Path finder', detail: 'Clear 10 levels', icon: 'target', target: 10, unit: 'levels', value: input => input.completed },
  { id: 'thirty-levels', title: 'Halfway hero', detail: 'Clear 30 levels', icon: 'shield', target: 30, unit: 'levels', value: input => input.completed },
  { id: 'all-levels', title: 'Course champion', detail: 'Clear all 65 levels', icon: 'trophy', target: 65, unit: 'levels', value: input => input.completed },
  { id: 'speed-40', title: 'Quick fingers', detail: 'Reach 40 WPM', icon: 'fire', target: 40, unit: 'WPM', value: input => input.bestWpm },
  { id: 'speed-60', title: 'Fast lane', detail: 'Reach 60 WPM', icon: 'bolt', target: 60, unit: 'WPM', value: input => input.bestWpm },
  { id: 'speed-80', title: 'Speed demon', detail: 'Reach 80 WPM', icon: 'fire', target: 80, unit: 'WPM', value: input => input.bestWpm },
  { id: 'streak-3', title: 'Three in a row', detail: 'Practice 3 days in a row', icon: 'fire', target: 3, unit: 'days', value: input => input.streak },
  { id: 'streak-7', title: 'Week warrior', detail: 'Practice 7 days in a row', icon: 'fire', target: 7, unit: 'days', value: input => input.streak },
  { id: 'streak-30', title: 'Month master', detail: 'Practice 30 days in a row', icon: 'trophy', target: 30, unit: 'days', value: input => input.streak },
  { id: 'xp-500', title: 'XP collector', detail: 'Earn 500 XP', icon: 'star', target: 500, unit: 'XP', value: input => input.xp },
  { id: 'xp-2000', title: 'XP legend', detail: 'Earn 2000 XP', icon: 'trophy', target: 2000, unit: 'XP', value: input => input.xp },
]

function cleanInput(input: AchievementInput): AchievementInput {
  return {
    lessons: safe(input.lessons),
    completed: safe(input.completed),
    bestWpm: safe(input.bestWpm),
    xp: safe(input.xp),
    streak: safe(input.streak),
  }
}

/** All milestones in a stable order, with progress from existing totals. */
export function achievementsFor(input: AchievementInput): Achievement[] {
  const clean = cleanInput(input)
  return DEFINITIONS.map(definition => {
    const raw = definition.value(clean)
    const value = Math.min(definition.target, definition.id.startsWith('speed-') ? Math.floor(raw) : Math.floor(raw))
    const earned = raw >= definition.target
    return {
      id: definition.id,
      title: definition.title,
      detail: definition.detail,
      icon: definition.icon,
      earned,
      value,
      target: definition.target,
      percent: Math.min(100, raw / definition.target * 100),
      progressLabel: `${value} / ${definition.target} ${definition.unit}`,
    }
  })
}

export function earnedAchievements(input: AchievementInput): Achievement[] {
  return achievementsFor(input).filter(achievement => achievement.earned)
}

/** The closest unearned milestone, or null when every milestone is earned. */
export function nextAchievement(input: AchievementInput): Achievement | null {
  const locked = achievementsFor(input).filter(achievement => !achievement.earned)
  if (locked.length === 0) return null
  return [...locked].sort((a, b) => b.percent - a.percent || a.target - b.target)[0]
}

export function achievementSummary(input: AchievementInput): { earned: number; total: number; next: Achievement | null } {
  const all = achievementsFor(input)
  return {
    earned: all.filter(achievement => achievement.earned).length,
    total: all.length,
    next: nextAchievement(input),
  }
}
