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
import { initialProgress, lessons, todayKey, type Page, type Progress } from '../progress'
import { useSound } from '../sound/SoundProvider'
import { useAuth } from '../auth/AuthProvider'
import { starsFor } from '../components/lesson/stars'
import { ROUNDS_PER_LEVEL } from '../components/lesson/rounds'
import { adaptiveRounds, recordAttempt, weakestKeys, type KeyModel } from '../components/lesson/adaptive'
import { readKeyModel, writeKeyModel } from '../components/lesson/adaptiveStore'
import type { LessonResultData } from '../components/lesson/useTypingLesson'
import { resetDailyTotals } from '../dailyProgress'
import { isFirstClear } from '../courseProgress'
import { levelIndex, levelKey } from '../progressMerge'
import { fetchLesson, fetchServerProgress, importServerProgress, sendCompletion, type ServerLesson } from '../progressSync'
import { applyCompletion, clearProgressCache, enqueuePending, flushPendingCompletions, importLegacyProgress, progressFromSnapshot, readPending, readProgressCache, writeProgressCache } from '../progressServer'
import { DUR, EASE, pageVariants } from '../motion/tokens'

const PAGE_ORDER: Page[] = ['Learn', 'Practice', 'Leagues', 'Quests', 'Profile', 'Settings']

type Launch = { eyebrow: string; title: string; detail: string; origin: LaunchPoint }

// Smart practice aims just below the learner's best speed so a targeted
// session stays a stretch, not a wall.
const adaptiveGoal = (bestWpm: number) => Math.max(12, Math.round(bestWpm * 0.9))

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
  const { status: authStatus, accessToken, openAuthPrompt, user } = useAuth()
  const userId = user?.id ?? ''
  const reduceMotion = useReducedMotion()
  const [storageUnavailable, setStorageUnavailable] = useState(false)
  const [page, setPage] = useState<Page>('Learn')
  const [direction, setDirection] = useState(1)
  const [lesson, setLesson] = useState<number | null>(null)
  const [loadingLesson, setLoadingLesson] = useState<number | null>(null)
  const [justCleared, setJustCleared] = useState<number | null>(null)
  const [launch, setLaunch] = useState<Launch | null>(null)
  const [progress, setProgress] = useState<Progress>(initialProgress)
  const [serverLesson, setServerLesson] = useState<ServerLesson | null>(null)
  const editionRef = useRef('typing-v4')
  const lessonRequestRef = useRef(0)
  const [accountSyncVersion, setAccountSyncVersion] = useState(0)
  const progressRef = useRef(progress)
  const [keyModel, setKeyModel] = useState<KeyModel>(() => readKeyModel())
  const keyModelRef = useRef(keyModel)
  const [adaptive, setAdaptive] = useState<string[] | null>(null)

  useEffect(() => { progressRef.current = progress }, [progress])

  const handleAttempt = useCallback((text: string, result: LessonResultData) => {
    const next = recordAttempt(keyModelRef.current, text, result.mistakes)
    keyModelRef.current = next
    setKeyModel(next)
    writeKeyModel(next)
  }, [])

  // The browser cache is per account and is not truth. It only shows the last
  // server snapshot fast, while a fresh snapshot loads or the device is offline.
  useEffect(() => {
    if (!userId) return
    if (!writeProgressCache(userId, progress)) setStorageUnavailable(true)
  }, [progress, userId])

  const refreshProgress = useCallback(async (forUserId: string, token: string) => {
    // One-time device import: an old browser blob joins this account once.
    // It is cleared only after the server accepts it, so a failed send
    // retries on the next load and a landed batch changes nothing twice.
    await importLegacyProgress(token, importServerProgress)
    const flushed = await flushPendingCompletions(forUserId, token, sendCompletion)
    const server = await fetchServerProgress(token)
    const derived = server ? progressFromSnapshot(server) : null
    if (server?.edition_id) editionRef.current = server.edition_id
    if (derived) {
      let next = derived
      // Completions still queued were not in that snapshot. Show them now;
      // the next good snapshot replaces this view with server truth.
      for (const pending of readPending(forUserId)) {
        const index = levelIndex(pending.level_key)
        if (index >= 0) next = applyCompletion(next, index, pending.stars, pending.wpm, pending.seconds)
      }
      setProgress(next)
    }
    void flushed
    setAccountSyncVersion(version => version + 1)
  }, [])

  const previousUserRef = useRef('')
  useEffect(() => {
    const previousUserId = previousUserRef.current
    if (previousUserId && previousUserId !== userId) clearProgressCache(previousUserId)
    previousUserRef.current = userId
    if (authStatus !== 'signed-in' || !accessToken || !userId) {
      if (authStatus === 'signed-out') setProgress(initialProgress())
      return
    }
    const cached = readProgressCache(userId)
    if (cached) setProgress(cached)
    void refreshProgress(userId, accessToken)
  }, [authStatus, accessToken, userId, refreshProgress])

  // Retry saved completions when the connection returns or the tab is seen again.
  useEffect(() => {
    if (!userId || !accessToken) return
    const retry = () => { void refreshProgress(userId, accessToken) }
    const onVisible = () => { if (document.visibilityState === 'visible') retry() }
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', onVisible)
    return () => { window.removeEventListener('online', retry); document.removeEventListener('visibilitychange', onVisible) }
  }, [accessToken, refreshProgress, userId])

  useEffect(() => {
    const refresh = () => setProgress(old => resetDailyTotals(old, todayKey()))
    const timer = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [])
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
    setServerLesson(null)
    setLesson(null)
    setAdaptive(null)
    setLoadingLesson(index)
    const request = ++lessonRequestRef.current
    const key = levelKey(index)
    if (key) void fetchLesson(editionRef.current, key).then(found => { if (lessonRequestRef.current === request) setServerLesson(found) })
    window.scrollTo(0, 0)
  }
  function finish(index: number, seconds: number, wpm: number, accuracy: number) {
    const earnedStars = starsFor(true, accuracy)
    setJustCleared(index)
    setProgress(old => applyCompletion(old, index, earnedStars, wpm, seconds))
    const key = levelKey(index)
    if (key && accessToken && userId) {
      const completion = { level_key: key, stars: earnedStars, wpm: Math.round(wpm), seconds: Math.round(seconds), completion_id: crypto.randomUUID() }
      // Persist the id before the first send. A retry is then the same
      // completion, so the server still counts it only once.
      enqueuePending(userId, completion)
      void flushPendingCompletions(userId, accessToken, sendCompletion).then(sent => {
        if (sent) void refreshProgress(userId, accessToken)
      })
    }
  }

  function startAdaptive() {
    if (authStatus !== 'signed-in') { openAuthPrompt('signin', 'Log in or sign up to play — smart practice is tied to your account.'); return }
    const rounds = adaptiveRounds(keyModelRef.current)
    if (!reduceMotion) {
      setLaunch({
        eyebrow: 'Smart practice',
        title: 'Your weakest keys',
        detail: `${ROUNDS_PER_LEVEL} rounds built from your misses`,
        origin: pressedOrigin(),
      })
    }
    play('select')
    setJustCleared(null)
    setServerLesson(null)
    setLesson(null)
    setLoadingLesson(null)
    setAdaptive(rounds)
    window.scrollTo(0, 0)
  }
  function closeAdaptive() {
    setAdaptive(null)
    setPage('Practice')
    window.scrollTo(0, 0)
  }

  const launchOverlay = <AnimatePresence>{launch && <LessonLaunch key="launch" eyebrow={launch.eyebrow} title={launch.title} detail={launch.detail} origin={launch.origin} />}</AnimatePresence>

  if (loadingLesson !== null || lesson !== null || adaptive !== null) {
    return <>
      {launchOverlay}
      <AnimatePresence mode="wait" initial={false}>
        {loadingLesson !== null
          ? <LessonLoading key={`loading-${loadingLesson}`} index={loadingLesson} onReady={openLesson}/>
          : adaptive !== null
            ? <motion.div key="adaptive" className="lesson-focused" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.quick, ease: EASE }}>
                <Lesson key="adaptive" index={0} bestWpm={progress.bestWpm} isFirstClear={false} showIntro={false} adaptive={{ rounds: adaptive, name: 'Smart practice', minWpm: adaptiveGoal(progress.bestWpm), maxMistakes: 4, resultTitle: 'Smart practice complete!' }} onAttempt={handleAttempt} onClose={closeAdaptive} onFinish={() => {}}/>
              </motion.div>
            : <motion.div key={`lesson-${lesson}`} className="lesson-focused" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.quick, ease: EASE }}>
                <Lesson key={lesson ?? 0} serverLesson={serverLesson} showIntro={isFirstClear(progress, lesson ?? 0)} isFirstClear={isFirstClear(progress, lesson ?? 0)} onNext={lesson !== null && lesson < lessons.length - 1 ? () => startLesson(lesson + 1) : undefined} index={lesson ?? 0} bestWpm={progress.bestWpm} onAttempt={handleAttempt} onClose={() => { setLesson(null); setPage('Learn'); window.scrollTo(0, 0) }} onFinish={finish}/>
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
            ? <PracticePage progress={progress} start={startLesson} weakKeys={weakestKeys(keyModel)} startAdaptive={startAdaptive}/>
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
