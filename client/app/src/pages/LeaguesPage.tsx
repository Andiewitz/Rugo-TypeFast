import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Icon } from '../components/Icon'
import { EASE, SPRING } from '../motion/tokens'
import { countdownLabel, leagueDayLabel, millisecondsUntilReset } from '../league.ts'
import type { DailyLeague, LeagueEntry, LeagueMe } from '../league.ts'
import { fetchDailyLeague } from '../leagueApi'
import { FriendLeague } from '../components/FriendLeague'
import { addFriend, readFriends, removeFriend } from '../friends.ts'
import './LeaguesPage.css'

type Status = 'idle' | 'loading' | 'ready' | 'error' | 'unauthorized'
type Person = { handle: string; display_name: string; avatar_url: string }

function Avatar({ person, small = false }: { person: Person; small?: boolean }) {
  const initial = (person.display_name || person.handle || '?').trim().charAt(0).toUpperCase() || '?'
  return <span className={`league-avatar ${small ? 'league-avatar-small' : ''}`} aria-hidden="true">
    {person.avatar_url ? <img src={person.avatar_url} alt="" referrerPolicy="no-referrer" loading="lazy"/> : initial}
  </span>
}

function PersonName({ person, friend = false }: { person: Person; friend?: boolean }) {
  return <div className="league-person">
    <strong>{person.display_name}</strong>
    <span>@{person.handle}{friend && <em className="league-friend-chip">Friend</em>}</span>
  </div>
}

function ownMessage(me: LeagueMe): string {
  if (!me.opted_in) return 'Your profile is private or leaderboard visibility is off. Turn both on in Profile settings to join the board.'
  if (me.rank === 0) return me.lessons > 0 ? 'Your profile is ready. Your rank will appear when you enter the standings.' : 'Finish a lesson today to enter the standings.'
  if (me.rank <= 20) return "You're in today's top 20. Keep typing to climb!"
  return 'Keep typing to reach the top 20.'
}

function PodiumCard({ entry, isMe, isFriend = false }: { entry: LeagueEntry; isMe: boolean; isFriend?: boolean }) {
  return <motion.article
    className={`podium-card podium-rank-${entry.rank} ${isMe ? 'is-me' : ''} ${isFriend ? 'is-friend' : ''}`}
    initial={{ opacity: 0, y: 14 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ ...SPRING.soft, delay: Math.min(entry.rank * 0.05, 0.2) }}
  >
    <span className="podium-rank" aria-label={`Rank ${entry.rank}`}>
      {entry.rank === 1 ? <Icon name="trophy" size={26}/> : `#${entry.rank}`}
    </span>
    <Avatar person={entry}/>
    <h2>{entry.display_name}</h2>
    <span className="podium-handle">@{entry.handle}{isFriend && <em className="league-friend-chip">Friend</em>}</span>
    <div className="podium-score"><strong>{entry.lessons}</strong><span>{entry.lessons === 1 ? 'lesson' : 'lessons'} today</span></div>
    <div className="podium-meta"><span>{entry.best_wpm} WPM best</span><span>{entry.xp} XP</span></div>
  </motion.article>
}

function LeagueBoard({ league, friends }: { league: DailyLeague; friends: string[] }) {
  const top = league.entries.slice(0, 3)
  const rest = league.entries.slice(3)
  const friendSet = new Set(friends)
  const isFriend = (entry: LeagueEntry) => friendSet.has(entry.handle.toLowerCase())
  return <>
    {top.length > 0 && <section className="league-podium" aria-label="Top three typists today">
      {top.map(entry => <PodiumCard key={`${entry.rank}-${entry.handle}`} entry={entry} isMe={league.me.opted_in && league.me.handle === entry.handle} isFriend={isFriend(entry)}/>) }
    </section>}
    {rest.length > 0 && <section className="league-more" aria-labelledby="league-more-heading">
      <h2 id="league-more-heading">{rest.length === 1 ? 'Rank 4' : `Ranks 4–${league.entries.length}`}</h2>
      <ol className="league-rows">
        {rest.map(entry => <motion.li
          className={`league-row ${league.me.opted_in && league.me.handle === entry.handle ? 'is-me' : ''} ${isFriend(entry) ? 'is-friend' : ''}`}
          key={`${entry.rank}-${entry.handle}`}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...SPRING.soft, delay: Math.min(rest.indexOf(entry) * 0.025, 0.25) }}
        >
          <span className="league-row-rank">{entry.rank}</span>
          <Avatar person={entry} small/>
          <PersonName person={entry} friend={isFriend(entry)}/>
          <div className="league-metrics">
            <span className="metric-lessons"><strong>{entry.lessons}</strong><small>lessons</small></span>
            <span className="metric-wpm"><strong>{entry.best_wpm}</strong><small>WPM</small></span>
            <span className="metric-xp"><strong>{entry.xp}</strong><small>XP</small></span>
          </div>
        </motion.li>)}
      </ol>
    </section>}
  </>
}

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
    <motion.section className="activity-card league-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
      <header className="league-head">
        <div>
          <span className="league-eyebrow">Daily league · {leagueDayLabel(league.day)} (UTC)</span>
          <h1>Today&apos;s league</h1>
          <p>Most lessons finished today wins. Replays count. Speed breaks ties.</p>
        </div>
        <div className="league-countdown" role="timer" aria-label="Time until the daily league resets">
          <span>Resets at midnight UTC</span>
          <strong>{countdownLabel(league.resets_at, nowMs)}</strong>
        </div>
      </header>

      {league.entries.length === 0
        ? <section className="league-empty" aria-label="Empty league">
            <Icon name="keyboard" size={38}/>
            <h2>No lessons on the board yet today</h2>
            <p>Finish a lesson to take first place. Everyone starts each UTC day at zero.</p>
            <button className="primary-button" type="button" onClick={startLesson}>Start a lesson</button>
          </section>
        : <LeagueBoard league={league} friends={friends}/>}

      <section className={`league-me ${me.opted_in ? 'is-in' : 'is-out'}`} aria-labelledby="league-me-heading">
        <div className="league-me-head">
          <Avatar person={me}/>
          <div className="league-me-identity">
            <span className="league-eyebrow">Your day</span>
            <h2 id="league-me-heading">{me.opted_in ? (me.rank > 0 ? `You are #${me.rank} today` : 'You are not ranked yet') : 'You are not on the leaderboard'}</h2>
            <p>{ownMessage(me)}</p>
          </div>
          {me.opted_in && me.rank > 0 && <span className="league-rank-pill">#{me.rank}</span>}
        </div>
        <div className="league-me-stats">
          <div><strong>{me.lessons}</strong><span>Lessons today</span></div>
          <div><strong>{me.best_wpm}</strong><span>Best WPM</span></div>
          <div><strong>{me.xp}</strong><span>XP today</span></div>
        </div>
        <div className="league-me-actions">
          {!me.opted_in
            ? <button className="league-secondary-button" type="button" onClick={openProfile}>Profile settings</button>
            : me.lessons === 0 && league.entries.length > 0
              ? <button className="primary-button" type="button" onClick={startLesson}>Start a lesson</button>
              : null}
        </div>
      </section>

      <FriendLeague league={league} friends={friends} onAdd={addFriendHandle} onRemove={removeFriendHandle}/>
    </motion.section>
  </main>
}
