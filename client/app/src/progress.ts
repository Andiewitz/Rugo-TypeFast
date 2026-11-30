import { sanitizeStars } from './components/lesson/savedStars.ts'
import { resetDailyTotals } from './dailyProgress.ts'
import { COURSE_VERSION, migrateCourseProgress, sanitizeArchivedCourse, sanitizeCompleted, sanitizeUnearnedLevels } from './courseProgress.ts'
export type Page = 'Learn' | 'Practice' | 'Leagues' | 'Quests' | 'Profile' | 'Settings'
export type Progress = { completed: number; stars: number[]; courseVersion: number; unearnedLevels: number[]; legacyCourse?: { completed: number; stars: number[] }; previousCourse?: { completed: number; stars: number[] }; xp: number; bestWpm: number; lessons: number; seconds: number; dates: string[]; today: string; todayLessons: number; todaySeconds: number; todayBest: number }
export { chapters, lessons } from './curriculum.ts'
import { lessons } from './curriculum.ts'
export const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` }
export function initialProgress(): Progress { return {completed:0,stars:[],courseVersion:COURSE_VERSION,unearnedLevels:[],xp:0,bestWpm:0,lessons:0,seconds:0,dates:[],today:todayKey(),todayLessons:0,todaySeconds:0,todayBest:0} }
export const PROGRESS_STORAGE_KEY = 'rugo-progress'
export function readProgress(): Progress { return readProgressAt(PROGRESS_STORAGE_KEY) }
export function readProgressAt(key: string): Progress {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    if (!value || typeof value.completed !== 'number' || !Array.isArray(value.dates)) return initialProgress()
    const migrated = migrateCourseProgress(value)
    const merged = {
      ...initialProgress(),
      ...migrated,
      completed: sanitizeCompleted(migrated.completed, lessons.length),
      stars: sanitizeStars(migrated.stars, lessons.length),
      unearnedLevels: sanitizeUnearnedLevels(migrated.unearnedLevels, lessons.length),
      legacyCourse: sanitizeArchivedCourse(migrated.legacyCourse),
      previousCourse: sanitizeArchivedCourse(migrated.previousCourse),
    }
    return resetDailyTotals(merged, todayKey())
  } catch { return initialProgress() }
}
export function streak(dates: string[]) { let count=0; const d=new Date(); if(!dates.includes(todayKey())) d.setDate(d.getDate()-1); while(true) { const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; if(!dates.includes(key)) break; count++; d.setDate(d.getDate()-1) } return count }
