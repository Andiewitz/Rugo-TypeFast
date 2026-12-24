import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Icon } from '../components/Icon'
import { Standings } from '../components/Standings'
import { EASE } from '../motion/tokens'
import { countdownLabel, leagueGoal, leagueDayLabel, millisecondsUntilReset } from '../league.ts'
import type { DailyLeague } from '../league.ts'
import { fetchDailyLeague } from '../leagueApi'
import { FriendLeague } from '../components/FriendLeague'
import { addFriend, readFriends, removeFriend } from '../friends.ts'
import './LeaguesPage.css'

type Status = 'idle' | 'loading' | 'ready' | 'error' | 'unauthorized'
function LoadingCard() {
  return <main className="activity league-page">
    <motion.section className="activity-card league-card league-state-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
      <p className="league-loading" role="status">Loading today&apos;s league…</p>
      <div className="league-loading-bars" aria-hidden="true"><span/><span/><span/></div>
    </motion.section>
  </main>
}

export function LeaguesPage({ syncVersion, accessToken, signedIn, signIn, startLesson, openProfile }: {
  syncVersion: number
  accessToken: string | null
  signedIn: boolean
  signIn: () => void
  startLesson: () => void
  openProfile: () => void
}) {
  const [status, setStatus] = useState<Status>('idle')
  const [league, setLeague] = useState<DailyLeague | null>(null)
  const [friends, setFriends] = useState<string[]>(() => readFriends())
  const [watching, setWatching] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const requestRef = useRef(0)
  const resetKeyRef = useRef('')

  const load = useCallback(async () => {
    if (!accessToken) return
    const request = ++requestRef.current
    setStatus('loading')
    const result = await fetchDailyLeague(accessToken)
    if (requestRef.current !== request) return
    if ('league' in result) {
      setLeague(result.league)
      setStatus('ready')
    } else {
      setLeague(null)
      setStatus(result.error === 'unauthorized' ? 'unauthorized' : 'error')
    }
  }, [accessToken])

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
    if (status !== 'ready' || !league) return
    const update = () => setNowMs(Date.now())
    const first = window.setTimeout(update, 0)
    const timer = window.setInterval(update, 1000)
    return () => { window.clearTimeout(first); window.clearInterval(timer) }
  }, [status, league])

  // When the countdown reaches zero, fetch once for the new UTC day. The
  // reset key stops a loop if the server and client clocks disagree.
  useEffect(() => {
    if (status !== 'ready' || !league || !accessToken) return
    if (millisecondsUntilReset(league.resets_at, nowMs) > 0) return
    const key = `${league.day}|${league.resets_at}`
    if (resetKeyRef.current === key) return
    resetKeyRef.current = key
    void load()
  }, [status, league, nowMs, accessToken, load])

  if (!signedIn) {
    return <main className="activity league-page">
      <motion.section className="activity-card league-card league-state-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
        <span className="league-state-icon"><Icon name="trophy" size={46}/></span>
        <h1>Join today&apos;s league</h1>
        <p>See how you rank against other typists. Every day starts fresh at midnight UTC, and the learner with the most lessons wins the day.</p>
        <button className="primary-button" type="button" onClick={signIn}>Log in or sign up</button>
      </motion.section>
    </main>
  }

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

  if (status === 'error') {
    return <main className="activity league-page">
      <motion.section className="activity-card league-card league-state-card" role="alert" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
        <span className="league-state-icon"><Icon name="shield" size={46}/></span>
        <h1>The league could not load</h1>
        <p>We could not load today&apos;s standings. Check your connection and try again.</p>
        <button className="primary-button" type="button" onClick={() => { void load() }}>Try again</button>
      </motion.section>
    </main>
  }

  if (!league || (status === 'loading' && !league) || status === 'idle') {
    return <LoadingCard/>
  }

  const me = league.me
  const refreshing = status === 'loading'
  function addFriendHandle(handle: string): string | null {
    const result = addFriend(handle)
    if (result.error) return result.error
    setFriends(result.friends)
    return null
  }
  function removeFriendHandle(handle: string) {
    setFriends(removeFriend(handle))
  }

  return <main className="activity league-page" aria-busy={refreshing}>
    <div className="league-content">
      <header className="league-head">
        <div>
          <span className="league-eyebrow"><Icon name="trophy" size={16}/> Daily league · {leagueDayLabel(league.day)} UTC</span>
          <h1>Today’s league</h1>
        </div>
        <span className="league-time" role="timer">{countdownLabel(league.resets_at, nowMs)}</span>
      </header>

      <section className="league-me" aria-label="Your standing">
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
        ? <FriendLeague league={league} friends={friends} onAdd={addFriendHandle} onRemove={removeFriendHandle}/>
        : <>
          <details className="league-rules">
            <summary>How ranking works</summary>
            Most lessons wins, including replays. Ties go to the highest WPM, then XP.
            Only first clears earn XP. The board resets at midnight UTC.
          </details>
          <Standings league={league} friends={friends}/>
        </>}
    </div>
  </main>
}
