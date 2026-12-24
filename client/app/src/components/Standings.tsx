import { publicProfilePath } from '../publicProfile.ts'
import { motion, useReducedMotion } from 'motion/react'
import { useState } from 'react'
import type { DailyLeague, LeagueEntry } from '../league.ts'
import './Standings.css'

function Avatar({ entry }: { entry: LeagueEntry }) {
  const [failed, setFailed] = useState('')
  const initial = Array.from(entry.display_name.trim() || entry.handle)[0]?.toUpperCase()
  return <span className="standing-avatar" aria-hidden="true">
    {entry.avatar_url && failed !== entry.avatar_url
      ? <img src={entry.avatar_url} alt="" referrerPolicy="no-referrer" onError={() => setFailed(entry.avatar_url)}/>
      : initial}
  </span>
}

export function Standings({ league, friends }: { league: DailyLeague; friends: string[] }) {
  const reduced = useReducedMotion()
  const { entries, me } = league
  if (!entries.length) return <div className="standings-empty">
    <h2>It’s a fresh day</h2>
    <p>No public scores yet. Today’s first finisher will appear here.</p>
  </div>
  return <ol className="standings" aria-label="Today’s top typists" data-podium={entries.length >= 3}>
    {entries.map(entry => {
      const own = me.opted_in && me.handle === entry.handle
      const watched = friends.includes(entry.handle.toLowerCase())
      return <motion.li key={entry.handle} layout={reduced ? false : 'position'}
        transition={{ layout: { type: 'spring', stiffness: 380, damping: 34 } }} data-rank={entry.rank} className={own ? 'standing-own' : ''}>
        <span className="standing-position" aria-label={`Rank ${entry.rank}`}>{entry.rank}</span>
        <Avatar entry={entry}/>
        <a className="standing-person" href={publicProfilePath(entry.handle)} target="_blank" rel="noreferrer"
          aria-label={`Open ${entry.display_name} (@${entry.handle})${own ? ", you" : watched ? ", watching" : ""} in a new tab`}>
          <strong title={entry.display_name}>{entry.display_name || entry.handle}</strong>
          <span title={`@${entry.handle}`}>{own ? 'You' : watched ? 'Watching · ' : ''}{!own && `@${entry.handle}`}</span>
        </a>
        <div className="standing-score"><b>{entry.lessons}</b> {entry.lessons === 1 ? 'lesson' : 'lessons'}</div>
        <span className="standing-extra">{entry.best_wpm} WPM · {entry.xp} XP</span>
      </motion.li>
    })}
  </ol>
}
