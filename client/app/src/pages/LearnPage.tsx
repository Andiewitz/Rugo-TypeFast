import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Sidebar } from '../components/Sidebar'
import { LearningPath } from '../components/LearningPath'
import { ProgressPanel } from '../components/ProgressPanel'
import { Lesson } from '../components/Lesson'
import { LessonLoading } from '../components/LessonLoading'
import { LessonLaunch, type LaunchPoint } from '../components/LessonLaunch'
import { InfoPage } from './InfoPage'
import { PracticePage } from './PracticePage'
import { ProfilePage } from './ProfilePage'
import { SettingsPage } from './SettingsPage'
import { lessons, readProgress, todayKey, type Page } from '../progress'
import { useSound } from '../sound/SoundProvider'
import { useAuth } from '../auth/AuthProvider'
import { recordBestStars, starsFor } from '../components/lesson/stars'
import { ROUNDS_PER_LEVEL } from '../components/lesson/rounds'
import { resetDailyTotals } from '../dailyProgress'
import { isFirstClear } from '../courseProgress'
import { levelKey, mergeServerProgress, progressToImport } from '../progressMerge'
import { fetchServerProgress, importServerProgress, sendCompletion } from '../progressSync'
import { DUR, EASE, pageVariants } from '../motion/tokens'

const PAGE_ORDER: Page[] = ['Learn', 'Practice', 'Leagues', 'Quests', 'Profile', 'Settings']

type Launch = { eyebrow: string; title: string; detail: string; origin: LaunchPoint }

function pressedOrigin(): LaunchPoint {
  const element = document.activeElement
  // Only a pressed control gives a useful origin; the document body would
  // report a rect the size of the whole page.
  const control = element instanceof HTMLElement && element.matches('button, a[href], [role="button"]') ? element : null
  const rect = control?.getBoundingClientRect()
  if (rect && rect.width > 0 && rect.height > 0) return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 }
}

export function LearnPage() {
  const { play } = useSound()
  const { status: authStatus, accessToken, openAuthPrompt } = useAuth()
  const reduceMotion = useReducedMotion()
  const [storageUnavailable, setStorageUnavailable] = useState(false)
  const [page, setPage] = useState<Page>('Learn')
  const [direction, setDirection] = useState(1)
  const [lesson, setLesson] = useState<number | null>(null)
  const [loadingLesson, setLoadingLesson] = useState<number | null>(null)
  const [justCleared, setJustCleared] = useState<number | null>(null)
  const [launch, setLaunch] = useState<Launch | null>(null)
  const [progress, setProgress] = useState(readProgress)
  const [accountSyncVersion, setAccountSyncVersion] = useState(0)
  const progressRef = useRef(progress)

  useEffect(() => { progressRef.current = progress }, [progress])

  useEffect(() => { try { localStorage.setItem('rugo-progress', JSON.stringify(progress)); setStorageUnavailable(false) } catch { setStorageUnavailable(true) } }, [progress])
  useEffect(() => {
    const refresh = () => setProgress(old => resetDailyTotals(old, todayKey()))
    const timer = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [])
  // Signing in pulls the account's saved levels, uploads anything this device
  // cleared before it was signed in, and folds the result in. Local progress
  // is never lowered, because it can hold unsynced clears.
  useEffect(() => {
    if (authStatus !== 'signed-in' || !accessToken) return
    let active = true
    fetchServerProgress(accessToken).then(async server => {
      if (!active) return
      if (!server) {
        setAccountSyncVersion(version => version + 1)
        return
      }
      const local = progressRef.current
      setProgress(old => mergeServerProgress(old, server))
      const totals = { lessons: local.lessons, seconds: Math.round(local.seconds), best_wpm: Math.round(local.bestWpm) }
      if (local.completed > 0 || local.lessons > 0 || local.seconds > 0 || local.bestWpm > 0) {
        await importServerProgress(accessToken, progressToImport(local, server), totals)
      }
      if (!active) return
      // A profile opened during sign-in may have fetched its stats before the
      // backfill landed. Signal completion so it reads them again.
      setAccountSyncVersion(version => version + 1)
    })
    return () => { active = false }
  }, [authStatus, accessToken])
  useEffect(() => {
    if (!launch) return
    const timer = window.setTimeout(() => setLaunch(null), 1000)
    return () => window.clearTimeout(timer)
  }, [launch])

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
    const next = lessons[index]
    if (!reduceMotion) {
      setLaunch({
        eyebrow: `Chapter ${next.chapterIndex + 1} · Level ${next.levelIndex + 1}`,
        title: next.name,
        detail: `${ROUNDS_PER_LEVEL} rounds · ${next.minWpm} WPM goal`,
        origin: pressedOrigin(),
      })
    }
    play('select')
    setJustCleared(null)
    setLesson(null)
    setLoadingLesson(index)
    window.scrollTo(0, 0)
  }
  function finish(index: number, seconds: number, wpm: number, accuracy: number) {
    const earnedStars = starsFor(true, accuracy)
    setJustCleared(index)
    setProgress(old => { const today = todayKey(); const same = old.today === today; const firstClear = isFirstClear(old, index); return { ...old, completed: Math.max(old.completed, index + 1), stars: recordBestStars(old.stars, index, earnedStars), unearnedLevels: old.unearnedLevels.filter(level => level !== index), xp: old.xp + (firstClear ? 20 : 0), bestWpm: Math.max(old.bestWpm, wpm), lessons: old.lessons + 1, seconds: old.seconds + seconds, dates: old.dates.includes(today) ? old.dates : [...old.dates, today], today, todayLessons: (same ? old.todayLessons : 0) + 1, todaySeconds: (same ? old.todaySeconds : 0) + seconds, todayBest: Math.max(same ? old.todayBest : 0, wpm) } })
    const key = levelKey(index)
    if (key && accessToken) void sendCompletion(accessToken, { level_key: key, stars: earnedStars, wpm: Math.round(wpm), seconds: Math.round(seconds), completion_id: crypto.randomUUID() })
  }

  const launchOverlay = <AnimatePresence>{launch && <LessonLaunch key="launch" eyebrow={launch.eyebrow} title={launch.title} detail={launch.detail} origin={launch.origin} />}</AnimatePresence>

  if (loadingLesson !== null || lesson !== null) {
    return <>
      {launchOverlay}
      <AnimatePresence mode="wait" initial={false}>
        {loadingLesson !== null
          ? <LessonLoading key={`loading-${loadingLesson}`} index={loadingLesson} onReady={openLesson}/>
          : <motion.div key={`lesson-${lesson}`} className="lesson-focused" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.quick, ease: EASE }}>
              <Lesson key={lesson ?? 0} showIntro={isFirstClear(progress, lesson ?? 0)} isFirstClear={isFirstClear(progress, lesson ?? 0)} onNext={lesson !== null && lesson < lessons.length - 1 ? () => startLesson(lesson + 1) : undefined} index={lesson ?? 0} bestWpm={progress.bestWpm} onClose={() => { setLesson(null); setPage('Learn'); window.scrollTo(0, 0) }} onFinish={finish}/>
            </motion.div>}
      </AnimatePresence>
    </>
  }

  return <div className="app-shell">
    {launchOverlay}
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
            : page === 'Profile'
              ? <ProfilePage accessToken={accessToken} signedIn={authStatus === 'signed-in'} progress={progress} syncVersion={accountSyncVersion} signIn={() => openAuthPrompt('signin', 'Log in or sign up to claim your profile.')}/>
              : page === 'Settings'
                ? <SettingsPage/>
                : <InfoPage page={page} progress={progress} start={() => startLesson(0)}/>}
      </motion.div>
    </AnimatePresence>
    <ProgressPanel progress={progress} navigate={navigate}/>
    {storageUnavailable && <p className="storage-notice" role="status">Progress could not be saved on this device. Check your browser storage settings.</p>}
  </div>
}
