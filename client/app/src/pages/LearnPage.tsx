import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Sidebar } from '../components/Sidebar'
import { LearningPath } from '../components/LearningPath'
import { ProgressPanel } from '../components/ProgressPanel'
import { Lesson } from '../components/Lesson'
import { LessonLoading } from '../components/LessonLoading'
import { LessonLaunch, type LaunchPoint } from '../components/LessonLaunch'
import { readOnboarding, shouldShowOnboarding } from '../onboarding'
import { Onboarding } from '../components/Onboarding'
import { LeaguesPage } from './LeaguesPage'
import { PracticePage } from './PracticePage'
import { SprintPage } from './SprintPage'
import { QuestsPage } from './QuestsPage'
import { ProfilePage } from './ProfilePage'
import { SettingsPage } from './SettingsPage'
import { initialProgress, lessons, todayKey, type Page, type Progress } from '../progress'
import { useSound } from '../sound/SoundProvider'
import { useAuth } from '../auth/AuthProvider'
import { starsFor } from '../components/lesson/stars'
import { ROUNDS_PER_LEVEL } from '../components/lesson/rounds'
import { resetDailyTotals } from '../dailyProgress'
import { isFirstClear } from '../courseProgress'
import { levelIndex, levelKey } from '../progressMerge'
import { fetchLesson, fetchServerProgress, importServerProgress, sendCompletion, type ServerLesson } from '../progressSync'
import { fetchDailyLeague } from '../leagueApi'
import { dailyLoopSummary, type LeagueSnapshot } from '../dailyLoop.ts'
import { readKeyboardLayout, type KeyboardLayoutId } from '../keyboardLayouts.ts'
import { writeCachedHandle } from '../share.ts'
import { applyCompletion, clearProgressCache, enqueuePending, flushPendingCompletions, importLegacyProgress, progressFromSnapshot, readPending, readProgressCache, writeProgressCache } from '../progressServer'
import { DUR, EASE, pageVariants } from '../motion/tokens'

const PAGE_ORDER: Page[] = ['Learn', 'Practice', 'Sprint', 'Leagues', 'Quests', 'Profile', 'Settings']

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
  const { status: authStatus, accessToken, openAuthPrompt, prompt, user } = useAuth()
  const userId = user?.id ?? ''
  const reduceMotion = useReducedMotion()
  const [firstVisit, setFirstVisit] = useState(() => shouldShowOnboarding(initialProgress(), readOnboarding()))
  const pendingLesson = useRef<number | null>(null)
  const [storageUnavailable, setStorageUnavailable] = useState(false)
  const [page, setPage] = useState<Page>('Learn')
  const [direction, setDirection] = useState(1)
  const [lesson, setLesson] = useState<number | null>(null)
  const [loadingLesson, setLoadingLesson] = useState<number | null>(null)
  const [justCleared, setJustCleared] = useState<number | null>(null)
  const [launch, setLaunch] = useState<Launch | null>(null)
  const [progress, setProgress] = useState<Progress>(initialProgress)
  const [serverLesson, setServerLesson] = useState<ServerLesson | null>(null)
  const [resultProgress, setResultProgress] = useState<Progress | null>(null)
  const [resultLeague, setResultLeague] = useState<LeagueSnapshot | null>(null)
  const [keyboardLayout, setKeyboardLayout] = useState<KeyboardLayoutId>(() => readKeyboardLayout())
  const editionRef = useRef('typing-v4')
  const lessonRequestRef = useRef(0)
  const resultRequestRef = useRef(0)
  const [accountSyncVersion, setAccountSyncVersion] = useState(0)
  const progressRef = useRef(progress)

  useEffect(() => { progressRef.current = progress }, [progress])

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
    resultRequestRef.current += 1
    setDirection(PAGE_ORDER.indexOf(next) >= PAGE_ORDER.indexOf(page) ? 1 : -1)
    setJustCleared(null)
    setLoadingLesson(null)
    setLesson(null)
    setResultProgress(null)
    setResultLeague(null)
    setKeyboardLayout(readKeyboardLayout())
    setPage(next)
    window.scrollTo(0, 0)
  }
  const openLesson = useCallback((index: number) => { setLoadingLesson(null); setLesson(index) }, [])
  function startLesson(index: number) {
    if (authStatus !== 'signed-in') { pendingLesson.current = index; openAuthPrompt('signin', 'Log in or sign up to play — levels and progress are tied to your account.'); return }
    resultRequestRef.current += 1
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
    setResultProgress(null)
    setResultLeague(null)
    setLoadingLesson(index)
    const request = ++lessonRequestRef.current
    const key = levelKey(index)
    if (key) void fetchLesson(editionRef.current, key).then(found => { if (lessonRequestRef.current === request) setServerLesson(found) })
    window.scrollTo(0, 0)
  }
  function finish(index: number, seconds: number, wpm: number, accuracy: number) {
    const earnedStars = starsFor(true, accuracy)
    setJustCleared(index)
    const nextProgress = applyCompletion(progressRef.current, index, earnedStars, wpm, seconds)
    progressRef.current = nextProgress
    setProgress(nextProgress)
    setResultProgress(nextProgress)
    setResultLeague(null)
    const resultRequest = ++resultRequestRef.current
    const loadResultLeague = (token: string) => {
      void fetchDailyLeague(token).then(result => {
        if (resultRequestRef.current !== resultRequest || !('league' in result)) return
        if (result.league.me.opted_in && result.league.me.handle) writeCachedHandle(result.league.me.handle)
        setResultLeague({ rank: result.league.me.rank, optedIn: result.league.me.opted_in, lessons: result.league.me.lessons })
      })
    }
    const key = levelKey(index)
    if (key && accessToken && userId) {
      const completion = { level_key: key, stars: earnedStars, wpm: Math.round(wpm), seconds: Math.round(seconds), completion_id: crypto.randomUUID() }
      // Persist the id before the first send. A retry is then the same
      // completion, so the server still counts it only once.
      enqueuePending(userId, completion)
      void flushPendingCompletions(userId, accessToken, sendCompletion).then(sent => {
        if (sent) void refreshProgress(userId, accessToken)
        loadResultLeague(accessToken)
      })
    } else if (accessToken) {
      loadResultLeague(accessToken)
    }
  }

  const nextLessonIndex = Math.min(progress.completed, lessons.length - 1)
  const resultDaily = resultProgress ? dailyLoopSummary(resultProgress, resultLeague) : null
  const currentDaily = dailyLoopSummary(progress, resultLeague)
  const openResultPage = (next: Page) => { setLesson(null); setLoadingLesson(null); navigate(next) }
  const launchOverlay = <AnimatePresence>{launch && <LessonLaunch key="launch" eyebrow={launch.eyebrow} title={launch.title} detail={launch.detail} origin={launch.origin} />}</AnimatePresence>

  // Wait for the success animation. Closing without signing in cancels the handoff.
  const resumeLesson = useEffectEvent((index: number) => startLesson(index))
  useEffect(() => {
    if (prompt || pendingLesson.current === null) return
    const index = pendingLesson.current
    pendingLesson.current = null
    if (authStatus === 'signed-in') resumeLesson(index)
  }, [prompt, authStatus])

  if (firstVisit && authStatus === 'loading') return <main aria-busy="true"/>
  if (firstVisit && authStatus === 'signed-out') {
    return <Onboarding finish={index => {
      setFirstVisit(false)
      if (index !== null) {
        pendingLesson.current = index
        openAuthPrompt('signup', 'Save your goal and start your first lesson.')
      }
    }}/>
  }

  if (loadingLesson !== null || lesson !== null) {
    return <>
      {launchOverlay}
      <AnimatePresence mode="wait" initial={false}>
        {loadingLesson !== null
          ? <LessonLoading key={`loading-${loadingLesson}`} index={loadingLesson} onReady={openLesson}/>
          : <motion.div key={`lesson-${lesson}`} className="lesson-focused" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.quick, ease: EASE }}>
              <Lesson key={lesson ?? 0} serverLesson={serverLesson} showIntro={isFirstClear(progress, lesson ?? 0)} isFirstClear={isFirstClear(progress, lesson ?? 0)} onNext={lesson !== null && lesson < lessons.length - 1 ? () => startLesson(lesson + 1) : undefined} index={lesson ?? 0} bestWpm={progress.bestWpm} onClose={() => { resultRequestRef.current += 1; setLesson(null); setResultProgress(null); setResultLeague(null); setKeyboardLayout(readKeyboardLayout()); setPage('Learn'); window.scrollTo(0, 0) }} onFinish={finish} daily={resultDaily ?? currentDaily} onOpenQuests={() => openResultPage('Quests')} onOpenLeagues={() => openResultPage('Leagues')} keyboardLayout={keyboardLayout}/>
            </motion.div>}
      </AnimatePresence>
    </>
  }

  return <div className="app-shell">
    {launchOverlay}
    <Sidebar page={page} navigate={navigate} keyboardLayout={keyboardLayout}/>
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
          ? <LearningPath unearnedLevels={progress.unearnedLevels} hasLegacy={Boolean(progress.legacyCourse || progress.previousCourse)} stars={progress.stars} completed={progress.completed} justCleared={justCleared} start={startLesson} />
          : page === 'Practice'
            ? <PracticePage progress={progress} start={startLesson} openSprint={() => navigate('Sprint')} keyboardLayout={keyboardLayout}/>
            : page === 'Sprint'
              ? <SprintPage userId={userId} keyboardLayout={keyboardLayout} onBack={() => navigate('Practice')}/>
            : page === 'Leagues'
              ? <LeaguesPage key={accessToken ?? 'signed-out'} accessToken={accessToken} signedIn={authStatus === 'signed-in'} signIn={() => openAuthPrompt('signin', 'Log in or sign up to join the daily league.')} startLesson={() => startLesson(nextLessonIndex)} openProfile={() => navigate('Profile')}/>
            : page === 'Quests'
              ? <QuestsPage progress={progress} signedIn={authStatus === 'signed-in'} signIn={() => openAuthPrompt('signin', 'Log in or sign up to keep your daily quests.')} startLesson={() => startLesson(nextLessonIndex)} openLeagues={() => navigate('Leagues')}/>
            : page === 'Profile'
              ? <ProfilePage accessToken={accessToken} signedIn={authStatus === 'signed-in'} progress={progress} syncVersion={accountSyncVersion} signIn={() => openAuthPrompt('signin', 'Log in or sign up to claim your profile.')}/>
              : <SettingsPage onLayoutChange={setKeyboardLayout}/>}
      </motion.div>
    </AnimatePresence>
    <ProgressPanel progress={progress} navigate={navigate}/>
    {storageUnavailable && <p className="storage-notice" role="status">Progress could not be saved on this device. Check your browser storage settings.</p>}
  </div>
}
