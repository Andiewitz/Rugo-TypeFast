import { publicProfilePath } from '../publicProfile.ts'
import { useState, type FormEvent } from 'react'
import { Icon } from './Icon'
import { friendStandings, friendSummary, normalizeFriendHandle, type FriendEntry } from '../friends.ts'
import type { DailyLeague } from '../league.ts'
import './FriendLeague.css'

export function FriendLeague({ league, friends, onAdd, onRemove, onImport }: {
  league: DailyLeague
  friends: string[]
  onAdd: (handle: string) => string | null
  onRemove: (handle: string) => string | null
  onImport?: () => string | null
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
        <span className="league-eyebrow">Saved on this device</span>
        <h2 id="friend-league-title">Your watchlist</h2>
        <p>Watch up to eight handles on this browser. Manual entries aren’t verified. Only public top 20 scores appear.</p>
      </div>
      <span className="friend-league-count"><Icon name="user" size={16}/> {summary.count} / 8</span>
    </header>

    <form className="friend-league-form" onSubmit={submit}>
      <label className="friend-league-label" htmlFor="friend-handle">Watch a handle</label>
      <div className="friend-league-row">
        <input id="friend-handle" value={value} onChange={event => { setValue(event.target.value); setError(null) }} placeholder="@handle" autoComplete="off" spellCheck={false} maxLength={21}/>
        <button type="submit">Watch</button>
      </div>
      {error && <p className="friend-league-error" role="alert">{error}</p>}
    </form>

    {friends.length > 0 && <ul className="friend-league-list" aria-label="Saved handles">
      {friends.map(handle => {
        const standing = standingByHandle.get(handle)
        return <li key={handle} className={standing ? 'is-on-board' : ''}>
          <span className="friend-league-avatar" aria-hidden="true">{handle.charAt(0).toUpperCase()}</span>
          <div className="friend-league-person">
            {standing
              ? <a href={publicProfilePath(handle)} target="_blank" rel="noreferrer">@{handle}</a>
              : <strong>@{handle}</strong>}
            <span>{standing ? `#${standing.rank} · ${standing.lessons} lesson${standing.lessons === 1 ? '' : 's'} · ${standing.best_wpm} WPM` : 'No public score in today’s top 20'}</span>
          </div>
          <button type="button" className="friend-league-remove" onClick={() => setError(onRemove(handle))} aria-label={`Remove ${handle}`}>Remove</button>
        </li>
      })}
    </ul>}

    {onImport && <details className="watch-import">
      <summary>Import an older list</summary>
      <p>This browser has a shared list. Import only if it’s yours. This moves the handles into your account’s list on this device.</p>
      <button type="button" onClick={() => setError(onImport())}>Import my list</button>
    </details>}
  </section>
}

export type { FriendEntry }
