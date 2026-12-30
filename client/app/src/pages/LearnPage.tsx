import { CustomPractice } from '../components/CustomPractice'
import { ActionDialog } from '../components/ActionDialog'
import { observeStanding } from '../leagueMovement.ts'
import { accountStorage } from '../accountStorage.ts'
import { beatLength, useOpeningBeat } from '../motion/openingBeat'
import { useSound } from '../sound/SoundProvider'
import { LessonSky } from '../components/RugoLoader'
import { useCallback, useMemo, useEffect, useEffectEvent, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Sidebar } from '../components/Sidebar'
import { LearningPath } from '../components/LearningPath'
import { ProgressPanel } from '../components/ProgressPanel'
import { checkpointStore } from '../components/lesson/checkpoint'
import { Lesson } from '../components/Lesson'
import { defaultOnboardingState, readOnboarding, shouldShowOnboarding, writeOnboarding, type OnboardingState } from '../onboarding'
import { Onboarding } from '../components/Onboarding'
import { LeaguesPage } from './LeaguesPage'
import { PracticePage } from './PracticePage'
import { SprintPage } from './SprintPage'
import { QuestsPage } from './QuestsPage'
import { ProfilePage } from './ProfilePage'
import { SettingsPage } from './SettingsPage'
import { initialProgress, lessons, type Page, type Progress } from '../progress'
import { useAuth } from '../auth/AuthProvider'
import { starsFor } from '../components/lesson/stars'
import { nextUtcMidnight, utcDayKey } from '../dayBoundary.ts'
import { resetDailyTotals } from '../dailyProgress'
import { usePageHistory } from './usePageHistory'
import { isFirstClear, continueAt } from '../courseProgress'
import { levelKey } from '../progressMerge'
import { retryDelay } from '../apiRetry'
import { syncAccountProgress } from '../progressSync'
import { fetchLesson } from '../courseApi'
import type { ServerLesson } from '../courseLesson'
import { fetchDailyLeague } from '../leagueApi'
import { dailyLoopSummary, type LeagueSnapshot, type SyncState } from '../dailyLoop.ts'
import { readKeyboardLayout, type KeyboardLayoutId } from '../keyboardLayouts.ts'
import { writeCachedHandle } from '../share.ts'
import { applyCompletion, clearProgressCache, enqueuePending, readProgressCache, writeProgressCache } from '../progressServer'
import { DUR, EASE, pageVariants } from '../motion/tokens'

const PAGE_ORDER: Page[] = ['Learn', 'Practice', 'Custom', 'Sprint', 'Leagues', 'Quests', 'Profile', 'Settings']

export function LearnPage() {
  const opening = useOpeningBeat()
  const { play } = useSound()
  const { status: authStatus, accessToken, openAuthPrompt, prompt, user } = useAuth()
  const userId = user?.id ?? ''
  const [preferences, setPreferences] = useState(() => readOnboarding() ?? defaultOnboardingState())
  function savePreferences(next: OnboardingState) {
    setPreferences(next)
    if (!writeOnboarding(next)) setStorageUnavailable(true)
  }
  const [signupIntent, setSignupIntent] = useState(() => {
    try { return sessionStorage.getItem('rugo-new-learner') === 'yes' } catch { return false }
  })
  useEffect(() => {
    if (userId) {
      try { sessionStorage.removeItem('rugo-new-learner') } catch { /* Storage disabled */ }
    }
  }, [userId])
  const pendingLesson = useRef<number | null>(null)
  const [storageUnavailable, setStorageUnavailable] = useState(false)
  const [profileSettings, setProfileSettings] = useState(false)
  const [page, setPage] = useState<Page>('Learn')
  const [direction, setDirection] = useState(1)
  const [lesson, setLesson] = useState<number | null>(null)
  const [loadingLesson, setLoadingLesson] = useState<number | null>(null)
  const [justCleared, setJustCleared] = useState<number | null>(null)
  const [progress, setProgress] = useState<Progress>(initialProgress)
  const firstVisit = shouldShowOnboarding(progress, preferences)
  const [serverLesson, setServerLesson] = useState<ServerLesson | null>(null)
  const [beforeLesson, setBeforeLesson] = useState<Progress | null>(null)
  const [resultProgress, setResultProgress] = useState<Progress | null>(null)
  const [resultLeague, setResultLeague] = useState<LeagueSnapshot | 'unavailable' | null>(null)
  const [keyboardLayout, setKeyboardLayout] = useState<KeyboardLayoutId>(() => readKeyboardLayout())
  const [edition, setEdition] = useState('typing-v4')
  const [lessonEdition, setLessonEdition] = useState("typing-v4")
  const lessonRequestRef = useRef<AbortController | null>(null)
  useEffect(() => () => lessonRequestRef.current?.abort(), [])
  const resultRequestRef = useRef(0)
  const [accountSyncVersion, setAccountSyncVersion] = useState(0)
  const progressRef = useRef(progress)
  const previousUserRef = useRef('')
  const syncRequest = useRef(0)
  const [rejected, setRejected] = useState(0)
  const lastCompletion = useRef('')
  const [retry, setRetry] = useState<{ userId: string; manual: boolean; at: number; attempt: number } | null>(null)
  const [syncState, setSyncState] = useState<SyncState>('confirmed')

  useEffect(() => { progressRef.current = progress }, [progress])

  // The browser cache is per account and is not truth. It only shows the last
  // server snapshot fast, while a fresh snapshot loads or the device is offline.
  useEffect(() => {
    if (!userId || previousUserRef.current !== userId) return
    if (!writeProgressCache(userId, progress)) setStorageUnavailable(true)
  }, [progress, userId])

  const refreshProgress = useCallback(async (forUserId: string, token: string, manual = false, attempt = 0) => {
    setRetry(null)
    const request = ++syncRequest.current
    const current = () => request === syncRequest.current && previousUserRef.current === forUserId
    const snapshot = await syncAccountProgress({
      userId: forUserId, token, manual, current, completionId: lastCompletion.current,
      onDelivery(state, count, deadline) {
        if (state === 'throttled' || (state === 'pending' && attempt < 4)) {
          const at = Date.now() + retryDelay(attempt, deadline)
          setRetry({ userId: forUserId, at, manual, attempt: attempt + 1 })
        }
        setRejected(count)
        setSyncState(state)
      },
    })
    if (!current()) return
    if (snapshot?.edition) setEdition(snapshot.edition)
    if (snapshot) {
      progressRef.current = snapshot.progress
      setProgress(snapshot.progress)
      setResultProgress(old => old ? snapshot.progress : null)
    }
    setAccountSyncVersion(version => version + 1)
  }, [])

  useEffect(() => {
    const previousUserId = previousUserRef.current
    if (previousUserId && previousUserId !== userId) clearProgressCache(previousUserId)
    previousUserRef.current = userId
    if (previousUserId !== userId) {
      lessonRequestRef.current?.abort()
      resultRequestRef.current++
      setBeforeLesson(null)
      setResultProgress(null)
      setResultLeague(null)
      setLesson(null)
      setLoadingLesson(null)
      lastCompletion.current = ''
      setRejected(0)
      setSyncState('confirmed')
      setEdition('typing-v4')
      setProgress(userId ? readProgressCache(userId) ?? initialProgress() : initialProgress())
    }
    if (authStatus !== 'signed-in' || !accessToken || !userId) {
      if (authStatus === 'signed-out') setProgress(initialProgress())
      return
    }
    void refreshProgress(userId, accessToken)
    const sequence = syncRequest
    return () => { sequence.current++ }
  }, [authStatus, accessToken, userId, refreshProgress])

  useEffect(() => {
    if (!retry || retry.userId !== userId || !accessToken) return
    const timer = window.setTimeout(() => {
      void refreshProgress(userId, accessToken, retry.manual, retry.attempt)
    }, Math.max(0, retry.at - Date.now()))
    return () => window.clearTimeout(timer)
  }, [accessToken, userId, retry, refreshProgress])

  // Retry saved completions when the connection returns or the tab is seen again.
  useEffect(() => {
    if (!userId || !accessToken) return
    if (retry) return
    const reconnect = () => { void refreshProgress(userId, accessToken) }
    const onVisible = () => { if (document.visibilityState === 'visible') reconnect() }
    window.addEventListener('online', reconnect)
    document.addEventListener('visibilitychange', onVisible)
    return () => { window.removeEventListener('online', reconnect); document.removeEventListener('visibilitychange', onVisible) }
  }, [accessToken, refreshProgress, retry, userId])

  useEffect(() => {
    let timer: number
    const refresh = () => {
      const day = utcDayKey()
      setProgress(old => resetDailyTotals(old, day))
      setResultProgress(old => old ? resetDailyTotals(old, day) : null)
      window.clearTimeout(timer)
      timer = window.setTimeout(refresh, nextUtcMidnight(new Date()).getTime() - Date.now() + 50)
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [])
  const [pendingLeave, setPendingLeave] = useState<{ proceed: () => void; cancel?: () => void } | null>(null)
  function checkProfile(proceed: () => void, cancel?: () => void) {
    if (page === 'Profile' && document.querySelector('[data-unsaved="true"]')) {
      setPendingLeave({ proceed, cancel })
    } else proceed()
  }
  function showPage(next: Page, settings = false) {
    setProfileSettings(settings)
    lessonRequestRef.current?.abort()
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
  function startLesson(index: number) {
    checkProfile(() => {
      if (authStatus === 'signed-in') routes.enterLevel(index)
      loadLesson(index)
    })
  }
  function loadLesson(index: number) {
    if (authStatus !== 'signed-in') { pendingLesson.current = index; openAuthPrompt(signupIntent ? 'signup' : 'signin', 'Log in or sign up to play — levels and progress are tied to your account.'); return }
    resultRequestRef.current += 1
    setJustCleared(null)
    lessonRequestRef.current?.abort()
    const request = new AbortController()
    lessonRequestRef.current = request
    setLoadingLesson(index)
    const duration = beatLength()
    if (duration) play('launch')
    const pending = fetchLesson(edition, index, request.signal)
    const beat = new Promise(resolve => window.setTimeout(resolve, duration))
    void Promise.all([pending, beat]).then(([found]) => {
      if (request.signal.aborted) return
      lessonRequestRef.current = null
      setResultProgress(null)
      setResultLeague(null)
      setServerLesson(found)
      setLessonEdition(edition)
      setLoadingLesson(null)
      setLesson(index)
    })
    window.scrollTo(0, 0)
  }
  const routes = usePageHistory(page, userId, entry => checkProfile(() => {
    if (entry.level !== undefined) {
      setPage(entry.section)
      loadLesson(entry.level)
      return
    }
    showPage(entry.section)
    if (entry.source !== undefined && entry.section !== 'Learn') {
      requestAnimationFrame(() => {
        window.scrollTo(0, entry.scroll ?? 0)
        document.querySelector<HTMLElement>(`[data-practice="${entry.source}"]`)?.focus({preventScroll:true})
      })
    }
  }, () => history.pushState({ rugo: { section: page } }, '')))
  function navigate(next: Page, settings = false) {
    checkProfile(() => {
      routes.switchPage(next)
      showPage(next, settings)
    })
  }
  function finish(index: number, seconds: number, wpm: number, accuracy: number) {
    routes.markFinished()
    const earnedStars = starsFor(true, accuracy)
    setJustCleared(index)
    setBeforeLesson(progressRef.current)
    const nextProgress = applyCompletion(progressRef.current, index, earnedStars, wpm, seconds)
    progressRef.current = nextProgress
    setProgress(nextProgress)
    setResultProgress(nextProgress)
    setResultLeague(null)
    const key = levelKey(index)
    if (key && accessToken && userId) {
      const completion = { level_key: key, stars: earnedStars, wpm: Math.round(wpm), seconds: Math.round(seconds), completion_id: crypto.randomUUID() }
      // Persist the id before the first send. A retry is then the same
      // completion, so the server still counts it only once.
      lastCompletion.current = completion.completion_id
      if (!enqueuePending(userId, completion)) setStorageUnavailable(true)
      setSyncState('saving')
      void refreshProgress(userId, accessToken)
    }
  }

  const resultDay = resultProgress?.today
  // A failed send must never present yesterday's or a previous lesson's
  // standing as the result of this attempt. Reconnect also takes this path.
  useEffect(() => {
    if (!resultDay || !accessToken || syncState !== 'confirmed') return
    const request = ++resultRequestRef.current
    const controller = new AbortController()
    void fetchDailyLeague(accessToken, controller.signal, 'standing').then(result => {
      if (controller.signal.aborted || resultRequestRef.current !== request) return
      if (!('league' in result)) {
        setResultLeague('unavailable')
        return
      }
      const { me } = result.league
      if (me.opted_in && me.handle) writeCachedHandle(me.handle, accountStorage(userId))
      setResultLeague({ day: result.league.day, movement: observeStanding(userId, result.league).label, rank: me.rank, optedIn: me.opted_in, lessons: me.lessons })
    })
    return () => controller.abort()
  }, [resultDay, accessToken, syncState, userId, beforeLesson])

  const nextLessonIndex = continueAt(progress.completed, preferences.recommendedIndex, lessons.length)
  const savedRounds = useMemo(() => {
    const rounds = new Map<number, number>()
    let recent: number | null = null
    let latest = -1
    if (lesson !== null || !userId) return { rounds, recent }
    for (let i = 0; i < lessons.length; i++) {
      if (i > progress.completed && i !== nextLessonIndex) continue
      const checkpoint = checkpointStore(userId, edition, i).read()
      if (!checkpoint) continue
      rounds.set(i, checkpoint.passed.length + 1)
      const time = checkpoint.savedAt ?? 0
      if (time > latest || (time === latest && i === nextLessonIndex)) {
        latest = time
        recent = i
      }
    }
    return { rounds, recent }
  }, [userId, edition, lesson, progress.completed, nextLessonIndex])
  const standing = accessToken ? resultLeague ?? 'checking' : null
  const resultDaily = resultProgress ? dailyLoopSummary(resultProgress, standing, undefined, syncState, beforeLesson) : null
  const currentDaily = dailyLoopSummary(progress, resultLeague)
  const openResultPage = (next: Page) => { setLesson(null); setLoadingLesson(null); navigate(next) }

  // Wait for the success animation. Closing without signing in cancels the handoff.
  const resumeLesson = useEffectEvent((index: number) => startLesson(index))
  useEffect(() => {
    if (prompt || pendingLesson.current === null) return
    const index = pendingLesson.current
    pendingLesson.current = null
    if (authStatus === 'signed-in') resumeLesson(index)
  }, [prompt, authStatus])

  if (firstVisit && (opening || authStatus === 'loading')) return <LessonSky label="Warming up the keys…"/>
  if (firstVisit && authStatus === 'signed-out') {
    return <Onboarding finish={(index, next) => {
      savePreferences(next)
      setSignupIntent(true)
      try { sessionStorage.setItem('rugo-new-learner', 'yes') } catch { /* Keep in memory */ }
      if (index !== null) {
        pendingLesson.current = index
        openAuthPrompt('signup', 'Save your goal and start your first lesson.')
      }
    }}/>
  }

  if (loadingLesson !== null || lesson !== null) {
    return <>
      <AnimatePresence initial={false}>
        {loadingLesson !== null
          ? <LessonSky key="loading" label="Lining up your lesson…" cancel={routes.close}/>
          : <motion.div key={`lesson-${lesson}`} className="lesson-focused" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.quick, ease: EASE }}>
              <Lesson onReplay={() => routes.markFinished(false)} userId={userId} edition={lessonEdition} key={lesson ?? 0} serverLesson={serverLesson} showIntro={isFirstClear(progress, lesson ?? 0)} isFirstClear={isFirstClear(progress, lesson ?? 0)} onNext={lesson !== null && lesson < lessons.length - 1 ? () => startLesson(lesson + 1) : undefined} index={lesson ?? 0} bestWpm={progress.bestWpm} onClose={routes.close} onFinish={finish} daily={resultDaily ?? currentDaily} onOpenQuests={() => openResultPage('Quests')} onOpenLeagues={() => openResultPage('Leagues')} keyboardLayout={keyboardLayout}/>
            </motion.div>}
      </AnimatePresence>
    </>
  }

  if (page === 'Sprint') return <SprintPage key={userId} userId={userId} keyboardLayout={keyboardLayout} onBack={routes.close}/>
  if (page === 'Custom') return <CustomPractice keyboardLayout={keyboardLayout} onBack={routes.close}/>

  return <div className="app-shell">
    {page === 'Profile' && <ActionDialog open={Boolean(pendingLeave)} warning
      title="Leave without saving?" message="Your profile changes will be lost."
      cancelLabel="Keep editing" onCancel={() => {
        setPendingLeave(null)
        pendingLeave?.cancel?.()
      }}>
      <button className="run-discard" onClick={() => {
        setPendingLeave(null)
        pendingLeave?.proceed()
      }}>Discard changes</button>
    </ActionDialog>}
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
          ? <LearningPath recent={savedRounds.recent} guest={authStatus !== 'signed-in'} resume={index => savedRounds.rounds.get(index)} active={nextLessonIndex} unearnedLevels={progress.unearnedLevels} hasLegacy={Boolean(progress.legacyCourse || progress.previousCourse)} stars={progress.stars} completed={progress.completed} justCleared={justCleared} start={startLesson} />
          : page === 'Practice'
            ? <PracticePage recent={savedRounds.recent} userId={userId} resume={index => savedRounds.rounds.get(index)} active={nextLessonIndex} progress={progress} start={startLesson} openSprint={() => navigate('Sprint')} openCustom={() => navigate('Custom')}/>
            : page === 'Leagues'
              ? <LeaguesPage userId={userId} syncVersion={accountSyncVersion} key={accessToken ?? 'signed-out'} accessToken={accessToken} signedIn={authStatus === 'signed-in'} signIn={() => openAuthPrompt('signin', 'Log in or sign up to join the daily league.')} startLesson={() => startLesson(nextLessonIndex)} openProfile={() => navigate('Profile', true)}/>
            : page === 'Quests'
              ? <QuestsPage syncState={syncState} progress={progress} signedIn={authStatus === 'signed-in'} signIn={() => openAuthPrompt('signin', 'Log in or sign up to keep your daily quests.')} startLesson={() => startLesson(nextLessonIndex)} openLeagues={() => navigate('Leagues')}/>
            : page === 'Profile'
              ? <ProfilePage start={() => startLesson(nextLessonIndex)} key={userId} userId={userId} showSettings={profileSettings} accessToken={accessToken} signedIn={authStatus === 'signed-in'} progress={progress} syncVersion={accountSyncVersion} signIn={() => openAuthPrompt('signin', 'Log in or sign up to claim your profile.')}/>
              : <SettingsPage goal={preferences.goal} onGoalChange={goal => savePreferences({...preferences, goal})} onLayoutChange={setKeyboardLayout}/>}
      </motion.div>
    </AnimatePresence>
    {page !== 'Profile' && (authStatus !== 'signed-out' || !['Quests', 'Leagues'].includes(page)) &&
      <ProgressPanel pending={syncState !== 'confirmed'} start={() => startLesson(nextLessonIndex)} goal={preferences.goal} progress={progress} navigate={navigate}/>}
    {userId && (storageUnavailable || rejected > 0 || syncState !== 'confirmed') &&
      <div className="storage-notice" role="status">
        {syncState === 'saving' ? 'Saving your lesson…'
          : syncState === 'unauthorized' ? 'Sign in again to send your saved lessons.'
          : syncState === 'throttled' ? 'Too many requests. We’ll retry automatically.'
          : syncState === 'pending' ? (storageUnavailable ? 'Keep this tab open and reconnect to save.' : 'Lesson queued. Reconnect to confirm rewards.')
          : rejected > 0 ? `Server declined ${rejected} ${rejected === 1 ? 'lesson' : 'lessons'}. Other lessons can still sync.`
          : 'Device storage unavailable. Stay online to save lessons.'}
        {syncState === 'unauthorized' ? <button onClick={() => openAuthPrompt('signin')}>Log in</button>
          : accessToken && syncState !== 'saving' && syncState !== 'throttled' && (rejected > 0 || syncState === 'pending') &&
          <button onClick={() => { setSyncState('saving'); void refreshProgress(userId, accessToken, true) }}>Retry save</button>}
      </div>}
  </div>
}
