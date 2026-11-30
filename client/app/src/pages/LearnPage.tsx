import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Sidebar } from '../components/Sidebar'
import { LearningPath } from '../components/LearningPath'
import { ProgressPanel } from '../components/ProgressPanel'
import { Lesson } from '../components/Lesson'
import { LessonLoading } from '../components/LessonLoading'
import { InfoPage } from './InfoPage'
import { PracticePage } from './PracticePage'
import { SettingsPage } from './SettingsPage'
import { lessons, readProgress, todayKey, type Page } from '../progress'
import { useSound } from '../sound/SoundProvider'
import { useAuth } from '../auth/AuthProvider'
import { recordBestStars, starsFor } from '../components/lesson/stars'
import { resetDailyTotals } from '../dailyProgress'
import { isFirstClear } from '../courseProgress'
import { DUR, EASE, pageVariants } from '../motion/tokens'

const PAGE_ORDER: Page[] = ['Learn', 'Practice', 'Leagues', 'Quests', 'Profile', 'Settings']

export function LearnPage() {
  const { play } = useSound()
  const { status: authStatus, openAuthPrompt } = useAuth()
  const [storageUnavailable, setStorageUnavailable] = useState(false)
  const [page, setPage] = useState<Page>('Learn')
  const [direction, setDirection] = useState(1)
  const [lesson, setLesson] = useState<number | null>(null)
  const [loadingLesson, setLoadingLesson] = useState<number | null>(null)
  const [justCleared, setJustCleared] = useState<number | null>(null)
  const [progress, setProgress] = useState(readProgress)

  useEffect(() => { try { localStorage.setItem('rugo-progress', JSON.stringify(progress)); setStorageUnavailable(false) } catch { setStorageUnavailable(true) } }, [progress])
  useEffect(() => {
    const refresh = () => setProgress(old => resetDailyTotals(old, todayKey()))
    const timer = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [])

  function navigate(next: Page) {
    setDirection(PAGE_ORDER.indexOf(next) >= PAGE_ORDER.indexOf(page) ? 1 : -1)
    setJustCleared(null)
    setLoadingLesson(null)
    setLesson(null)
    setPage(next)
    window.scrollTo(0, 0)
  }
  const openLesson = useCallback((index: number) => { setLoadingLesson(null); setLesson(index) }, [])
  function startLesson(index: number) {
    if (authStatus !== 'signed-in') { openAuthPrompt('signin', 'Log in or sign up to play — levels and progress are tied to your account.'); return }
    play('select')
    setJustCleared(null)
    setLesson(null)
    setLoadingLesson(index)
    window.scrollTo(0, 0)
  }
  function finish(index: number, seconds: number, wpm: number, accuracy: number) {
    setJustCleared(index)
    setProgress(old => { const today = todayKey(); const same = old.today === today; const firstClear = isFirstClear(old, index); return { ...old, completed: Math.max(old.completed, index + 1), stars: recordBestStars(old.stars, index, starsFor(true, accuracy)), unearnedLevels: old.unearnedLevels.filter(level => level !== index), xp: old.xp + (firstClear ? 20 : 0), bestWpm: Math.max(old.bestWpm, wpm), lessons: old.lessons + 1, seconds: old.seconds + seconds, dates: old.dates.includes(today) ? old.dates : [...old.dates, today], today, todayLessons: (same ? old.todayLessons : 0) + 1, todaySeconds: (same ? old.todaySeconds : 0) + seconds, todayBest: Math.max(same ? old.todayBest : 0, wpm) } })
  }

  if (loadingLesson !== null) return <LessonLoading key={loadingLesson} index={loadingLesson} onReady={openLesson} />
  const firstClear = lesson === null ? false : isFirstClear(progress, lesson)
  if (lesson !== null) return <div className="lesson-focused"><Lesson key={lesson} showIntro={firstClear} isFirstClear={firstClear} onNext={lesson < lessons.length - 1 ? () => startLesson(lesson + 1) : undefined} index={lesson} bestWpm={progress.bestWpm} onClose={() => { setLesson(null); setPage('Learn'); window.scrollTo(0, 0) }} onFinish={finish}/></div>

  return <div className="app-shell">
    <Sidebar page={page} navigate={navigate}/>
    <AnimatePresence mode="wait" initial={false} custom={direction}>
      <motion.div
        key={page}
        className="page-slot"
        custom={direction}
        variants={pageVariants}
        initial="enter"
        animate="center"
        exit="exit"
        transition={{ duration: DUR.base, ease: EASE }}
      >
        {page === 'Learn'
          ? <LearningPath unearnedLevels={progress.unearnedLevels} hasLegacy={Boolean(progress.legacyCourse || progress.previousCourse)} stars={progress.stars} completed={progress.completed} justCleared={justCleared} start={startLesson}/>
          : page === 'Practice'
            ? <PracticePage progress={progress} start={startLesson}/>
            : page === 'Settings'
              ? <SettingsPage/>
              : <InfoPage page={page} progress={progress} start={() => startLesson(0)}/>}
      </motion.div>
    </AnimatePresence>
    <ProgressPanel progress={progress} navigate={navigate}/>
    {storageUnavailable && <p className="storage-notice" role="status">Progress could not be saved on this device. Check your browser storage settings.</p>}
  </div>
}
