import { useState, type FormEvent } from 'react'
import { Icon } from './Icon'
import { friendStandings, friendSummary, normalizeFriendHandle, type FriendEntry } from '../friends.ts'
import type { DailyLeague } from '../league.ts'
import './FriendLeague.css'

export function FriendLeague({ league, friends, onAdd, onRemove }: {
  league: DailyLeague
  friends: string[]
  onAdd: (handle: string) => string | null
  onRemove: (handle: string) => void
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const standings = friendStandings(league.entries, friends)
  const summary = friendSummary(league.entries, friends)
  const standingByHandle = new Map(standings.map(entry => [entry.handle.toLowerCase(), entry]))

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalized = normalizeFriendHandle(value)
    if (!normalized) {
      setError('Enter a handle with 3–20 lowercase letters, numbers, or underscores.')
      return
    }
    const problem = onAdd(normalized)
    if (problem) {
      setError(problem)
      return
    }
    setValue('')
    setError(null)
  }

  return <section className="friend-league" aria-labelledby="friend-league-title">
    <header className="friend-league-head">
      <div>
        <span className="league-eyebrow">Your watch list</span>
        <h2 id="friend-league-title">Friends on today&apos;s board</h2>
        <p>{summary.message} The daily board shows the top 20, so friends outside the top 20 are not listed.</p>
      </div>
      <span className="friend-league-count"><Icon name="user" size={16}/> {summary.count}</span>
    </header>

    <form className="friend-league-form" onSubmit={submit}>
      <label className="friend-league-label" htmlFor="friend-handle">Add a friend by handle</label>
      <div className="friend-league-row">
        <input id="friend-handle" value={value} onChange={event => { setValue(event.target.value); setError(null) }} placeholder="@handle" autoComplete="off" spellCheck={false} maxLength={21}/>
        <button type="submit">Add friend</button>
      </div>
      {error && <p className="friend-league-error" role="alert">{error}</p>}
    </form>

    {friends.length > 0 && <ul className="friend-league-list" aria-label="Friends you follow">
      {friends.map(handle => {
        const standing = standingByHandle.get(handle)
        return <li key={handle} className={standing ? 'is-on-board' : ''}>
          <span className="friend-league-avatar" aria-hidden="true">{handle.charAt(0).toUpperCase()}</span>
          <div className="friend-league-person">
            <strong>@{handle}</strong>
            <span>{standing ? `#${standing.rank} · ${standing.lessons} lesson${standing.lessons === 1 ? '' : 's'} · ${standing.best_wpm} WPM` : 'Not in today\'s top 20'}</span>
          </div>
          <button type="button" className="friend-league-remove" onClick={() => onRemove(handle)} aria-label={`Remove ${handle}`}>Remove</button>
        </li>
      })}
    </ul>}

    {league.me.opted_in && league.me.rank > 0 && friends.length > 0 && <p className="friend-league-compare">You are #{league.me.rank} today with {league.me.lessons} lesson{league.me.lessons === 1 ? '' : 's'} and {league.me.best_wpm} WPM best.</p>}
  </section>
}

export type { FriendEntry }
