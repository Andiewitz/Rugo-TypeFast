import { useOpeningBeat } from '../motion/openingBeat'
import { RugoLoader } from '../components/RugoLoader'
import { accountStorage } from '../accountStorage.ts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Icon } from '../components/Icon'
import { LeagueScene } from '../components/LeagueScene'
import { Coach } from '../components/coach/Coach'
import { observeStanding, type Movement } from '../leagueMovement.ts'
import { Standings } from '../components/Standings'
import { EASE } from '../motion/tokens'
import { countdownLabel, leagueGoal, leagueDayLabel, millisecondsUntilReset } from '../league.ts'
import type { DailyLeague } from '../league.ts'
import { fetchDailyLeague } from '../leagueApi'
import { FriendLeague } from '../components/FriendLeague'
import { addFriend, importWatchlist, readFriends, removeFriend } from '../friends.ts'
import './LeaguesPage.css'

type Status = 'idle' | 'loading' | 'ready' | 'error' | 'unauthorized' | 'throttled'
function Countdown({ until }: { until: string }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return <span className="league-time" role="timer">{countdownLabel(until, now)}</span>
}

function LoadingCard() {
  return <main className="activity league-page">
    <motion.section className="activity-card league-card league-state-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
      <RugoLoader label="Checking today’s standings…"/>
    </motion.section>
  </main>
}

export function LeaguesPage({ userId, syncVersion, accessToken, signedIn, signIn, startLesson, openProfile }: {
  userId: string
  syncVersion: number
  accessToken: string | null
  signedIn: boolean
  signIn: () => void
  startLesson: () => void
  openProfile: () => void
}) {
  const opening = useOpeningBeat()
  const [status, setStatus] = useState<Status>('idle')
  const [retryAt, setRetryAt] = useState(0)
  const [league, setLeague] = useState<DailyLeague | null>(null)
  const storage = accountStorage(userId)
  const [friends, setFriends] = useState<string[]>(() => readFriends(storage))
  const [legacy, setLegacy] = useState(() => readFriends().length > 0)
  const [watching, setWatching] = useState(false)
  const [reaction, setReaction] = useState<Movement>({ mood: 'happy', label: '' })
  const requestRef = useRef(0)
  const resetKeyRef = useRef('')

  const load = useCallback(async () => {
    if (!accessToken) return
    const request = ++requestRef.current
    setStatus('loading')
    const result = await fetchDailyLeague(accessToken)
    if (requestRef.current !== request) return
    if ('league' in result) {
      setReaction(observeStanding(userId, result.league))
      setLeague(result.league)
      setStatus('ready')
    } else {
      setLeague(null)
      if (result.error === 'throttled') setRetryAt(result.retryAt)
      setStatus(result.error === 'unavailable' ? 'error' : result.error)
    }
  }, [accessToken, userId])

  useEffect(() => {
    if (status !== 'throttled' || !signedIn || !accessToken) return
    const timer = window.setTimeout(() => void load(), Math.max(1000, retryAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [status, retryAt, signedIn, accessToken, load])

  useEffect(() => {
    resetKeyRef.current = ''
    if (!signedIn || !accessToken) {
      requestRef.current += 1
      return
    }
    const start = window.setTimeout(() => { void load() }, 0)
    return () => { requestRef.current += 1; window.clearTimeout(start) }
  }, [signedIn, accessToken, load, syncVersion])

  useEffect(() => {
    if (status !== 'ready' || !league || !accessToken) return
    const key = league.day
    if (resetKeyRef.current === key) return
    const reset = window.setTimeout(() => {
      resetKeyRef.current = key
      void load()
    }, millisecondsUntilReset(league.resets_at))
    return () => window.clearTimeout(reset)
  }, [status, league, accessToken, load])

  if (!signedIn) {
    return <main className="activity league-page">
      <motion.section className="activity-card league-card league-state-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
        <Coach mood="happy"/>
        <h1>Join today&apos;s league</h1>
        <p>See how you rank against other typists. Every day starts fresh at midnight UTC, and the learner with the most lessons wins the day.</p>
        <button className="primary-button" type="button" onClick={signIn}>Log in or sign up</button>
      </motion.section>
    </main>
  }

  if (opening) return <LoadingCard/>

  if (status === 'unauthorized') {
    return <main className="activity league-page">
      <motion.section className="activity-card league-card league-state-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
        <span className="league-state-icon"><Icon name="lock" size={46}/></span>
        <h1>Sign in again</h1>
        <p>Your session ended before the league could load. Log in again to see today&apos;s standings.</p>
        <button className="primary-button" type="button" onClick={signIn}>Log in</button>
      </motion.section>
    </main>
  }

  if (status === 'throttled') {
    return <main className="activity league-page">
      <section className="activity-card league-card league-state-card" role="status">
        <h1>Taking a quick break</h1>
        <p>Too many refreshes. Your standings will reload automatically.</p>
      </section>
    </main>
  }

  if (status === 'error') {
    return <main className="activity league-page">
      <motion.section className="activity-card league-card league-state-card" role="alert" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
        <span className="league-state-icon"><Icon name="shield" size={46}/></span>
        <h1>Couldn’t load the league</h1>
        <p>Check your connection and try again. Your saved scores are safe.</p>
        <button className="primary-button" type="button" onClick={() => { void load() }}>Try again</button>
      </motion.section>
    </main>
  }

  if (!league || status === 'idle') {
    return <LoadingCard/>
  }

  const me = league.me
  const refreshing = status === 'loading'
  function addFriendHandle(handle: string): string | null {
    if (handle === me.handle) return 'Your own score is already shown above.'
    const result = addFriend(handle, storage)
    if (result.error) return result.error
    setFriends(result.friends)
    return null
  }
  function removeFriendHandle(handle: string) {
    const next = removeFriend(handle, storage)
    if (next.includes(handle)) return 'Could not remove that handle. Check device storage.'
    setFriends(next)
    return null
  }
  function importHandles() {
    const result = importWatchlist(storage, undefined, me.handle)
    setFriends(result.friends)
    setLegacy(readFriends().length > 0)
    return result.error
  }

  return <main className="activity league-page" aria-busy={refreshing}>
    <div className="league-content">
      <header className="league-head">
        <div>
          <span className="league-eyebrow"><Icon name="trophy" size={16}/> Activity league · {leagueDayLabel(league.day)} UTC</span>
          <h1>Today’s league</h1>
        </div>
        <Countdown until={league.resets_at}/>
      </header>

      <section className="league-me" aria-label="Your standing">
        <LeagueScene mood={reaction.mood}/>
        {reaction.label && <span className="race-change" role="status">{reaction.label}</span>}
        <h2>{!me.opted_in ? 'Off the board' : me.rank ? `You’re #${me.rank}` : me.lessons ? 'Score saved' : 'Ready to join?'}</h2>
        <p>{leagueGoal(league)}</p>
        {me.lessons > 0 && <div className="league-totals">
          <span>{me.lessons} {me.lessons === 1 ? 'lesson' : 'lessons'}</span>
          <span>{me.best_wpm} WPM</span>
          <span>{me.xp} XP</span>
        </div>}
        <button type="button" onClick={me.opted_in ? startLesson : openProfile}>
          {me.opted_in ? me.lessons ? 'Keep typing' : 'Start a lesson' : 'Profile settings'}
        </button>
      </section>

      <div className="league-switch" role="group" aria-label="Standings view">
        <button type="button" aria-pressed={!watching} onClick={() => setWatching(false)}>Top 20</button>
        <button type="button" aria-pressed={watching} onClick={() => setWatching(true)}>Watching{friends.length ? ` (${friends.length})` : ''}</button>
      </div>
      {watching
        ? <FriendLeague onImport={legacy ? importHandles : undefined} league={league} friends={friends} onAdd={addFriendHandle} onRemove={removeFriendHandle}/>
        : <>
          <details className="league-rules">
            <summary>How ranking works</summary>
            Most lessons wins, including replays. Ties go to the highest WPM, then XP.
            Only first clears earn XP. The board resets at {new Date(league.resets_at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})} local time (midnight UTC).
          </details>
          <Standings league={league} friends={friends} add={addFriendHandle} remove={removeFriendHandle}/>
        </>}
    </div>
  </main>
}
