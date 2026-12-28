import { RugoLoader } from '../components/RugoLoader'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { motion } from 'motion/react'
import { ProfileStats } from '../components/ProfileStats'
import { Achievements } from '../components/Achievements'
import { streakSummary } from '../streak.ts'
import { EASE } from '../motion/tokens'
import type { Progress } from '../progress'
import { fetchOwnProfile, saveOwnProfile, type OwnProfile, type ProfileChanges } from '../profileApi'
import { publicProfileURL } from '../publicProfile'
import { cachePublicHandle } from '../share.ts'
import './ProfilePage.css'

const emptyForm: ProfileChanges = {
  handle: '',
  display_name: '',
  avatar_url: '',
  visibility: 'private',
  show_on_leaderboard: false,
}

function formFrom(profile: OwnProfile): ProfileChanges {
  return {
    handle: profile.handle,
    display_name: profile.display_name,
    avatar_url: profile.avatar_url,
    visibility: profile.visibility,
    show_on_leaderboard: profile.visibility === 'public' && profile.show_on_leaderboard,
  }
}

const handlePattern = /^[a-z0-9_]{3,20}$/

function validAvatarURL(value: string) {
  if (!value) return true
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function ProfilePage({ userId, showSettings, accessToken, signedIn, progress, syncVersion, signIn }: {
  userId: string
  showSettings: boolean
  accessToken: string | null
  signedIn: boolean
  progress: Progress
  syncVersion: number
  signIn: () => void
}) {
  const dirty = useRef(false)
  const [editing, setEditing] = useState(showSettings)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [form, setForm] = useState<ProfileChanges>(emptyForm)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [shareNotice, setShareNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const shareLink = profile && profile.visibility === 'public' ? publicProfileURL(profile.handle, window.location.origin) : null

  useEffect(() => {
    if (!signedIn || !accessToken) {
      setProfile(null)
      setLoadError(null)
      setLoading(false)
      return
    }
    let active = true
    setLoading(true)
    setLoadError(null)
    fetchOwnProfile(accessToken).then(saved => {
      if (!active) return
      setLoading(false)
      if (!saved) {
        setLoadError('Your profile could not be loaded right now. Your local progress is still here.')
        return
      }
      setProfile(saved)
      if (!dirty.current) setForm(formFrom(saved))
      cachePublicHandle(userId, saved)
    })
    return () => { active = false }
  }, [signedIn, accessToken, syncVersion, userId])

  const changed = Boolean(profile && Object.entries(formFrom(profile)).some(([key, value]) => form[key as keyof ProfileChanges] !== value))
  useEffect(() => {
    if (!changed) return
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [changed])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!accessToken || saving) return
    const handle = form.handle.trim().toLowerCase()
    const displayName = form.display_name.trim()
    const avatarURL = form.avatar_url.trim()

    if (!handlePattern.test(handle)) {
      setNotice(null)
      setFormError('Handle must be 3 to 20 lowercase letters, numbers, or underscores.')
      return
    }
    if (!displayName) {
      setNotice(null)
      setFormError('Display name is required.')
      return
    }
    if ([...displayName].length > 40) {
      setNotice(null)
      setFormError('Display name must be at most 40 characters.')
      return
    }
    if (!validAvatarURL(avatarURL)) {
      setNotice(null)
      setFormError('Avatar URL must start with http:// or https://.')
      return
    }

    setSaving(true)
    setFormError(null)
    setNotice(null)
    const result = await saveOwnProfile(accessToken, {
      handle,
      display_name: displayName,
      avatar_url: avatarURL,
      visibility: form.visibility,
      show_on_leaderboard: form.show_on_leaderboard,
    })
    setSaving(false)
    if ('error' in result) {
      setFormError(result.error)
      return
    }
    setProfile(result.profile)
    setForm(formFrom(result.profile))
    dirty.current = false
    cachePublicHandle(userId, result.profile)
    setShareNotice(null)
    setNotice('Profile saved.')
  }

  async function copyShareLink() {
    if (!shareLink) return
    try {
      await navigator.clipboard.writeText(shareLink)
      setShareNotice('Link copied.')
    } catch {
      setShareNotice('Copy the link from the field above.')
    }
  }

  if (signedIn && loading && !profile) {
    return <main className="activity">
      <motion.section className="activity-card profile-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
        <RugoLoader label="Gathering your stats…"/>
      </motion.section>
    </main>
  }

  const stats = profile ? [
    { label: 'LEVELS', value: profile.stats.levels_cleared },
    { label: 'TOTAL XP', value: profile.stats.xp },
    { label: 'LESSONS', value: profile.stats.lessons },
    { label: 'BEST WPM', value: profile.stats.best_wpm },
  ] : [
    { label: 'LEVELS', value: progress.completed },
    { label: 'TOTAL XP', value: progress.xp },
    { label: 'LESSONS', value: progress.lessons },
    { label: 'BEST WPM', value: progress.bestWpm },
  ]
  const initial = (profile?.display_name || 'Y').trim().charAt(0).toUpperCase() || 'Y'

  return <main className="activity">
    <motion.section className="activity-card profile-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
      <header className="profile-head">
        <div className="profile-avatar" aria-hidden="true">
          {profile?.avatar_url ? <img src={profile.avatar_url} alt="" referrerPolicy="no-referrer"/> : initial}
        </div>
        <div className="profile-identity">
          <span className="profile-eyebrow">Your profile</span>
          <h1>{profile?.display_name || 'Typist'}</h1>
          <span className="profile-handle">@{profile?.handle || 'local'}</span>
          {profile && <span className={`profile-badge ${profile.visibility}`}>{profile.visibility === 'public' ? 'Public profile' : 'Private profile'}</span>}
        </div>
      </header>

      {loadError && <p className="profile-error" role="alert">{loadError}</p>}

      {profile && <div className="profile-edit" data-unsaved={changed}>
        {changed && <p role="status">Unsaved changes. Save your profile to apply them.</p>}
        <button className="profile-edit-button" type="button" aria-controls="profile-settings" aria-expanded={editing} onClick={() => setEditing(!editing)}>
          <strong>{editing ? 'Hide settings' : 'Edit profile'}</strong>
          <span>{profile.visibility === 'public' && profile.show_on_leaderboard ? 'League visible' : 'League hidden'}</span>
        </button>
      </div>}
      {profile && <div id="profile-settings" className="profile-drawer" inert={!editing}>
        <div className="profile-clip">
          <form className="profile-form" onChange={() => { dirty.current = true; setNotice(null) }} onSubmit={submit}>
            <div className="profile-form-head">
              <h2>Profile settings</h2>
              <span>Anyone with your link can see this profile when it is public.</span>
            </div>
            <div className="profile-form-row">
              <label>Visibility
                <select value={form.visibility} onChange={event => setForm(old => ({ ...old, visibility: event.target.value === 'private' ? 'private' : 'public' }))}>
                  <option value="public">Public</option>
                  <option value="private">Private</option>
                </select>
              </label>
              <label className="profile-check">
                <input type="checkbox" checked={form.show_on_leaderboard} onChange={event => setForm(old => ({ ...old, show_on_leaderboard: event.target.checked }))}/>
                Show me on leaderboards
              </label>
            </div>
            <p className="profile-hint">You appear on the daily leaderboard only when your profile is public and "Show me on leaderboards" is checked.</p>
            <label>Handle
              <input value={form.handle} onChange={event => setForm(old => ({ ...old, handle: event.target.value }))} maxLength={20} autoComplete="off" spellCheck={false}/>
            </label>
            <p className="profile-hint">3–20 lowercase letters, numbers, or underscores.</p>
            <label>Display name
              <input value={form.display_name} onChange={event => setForm(old => ({ ...old, display_name: event.target.value }))} maxLength={40}/>
            </label>
            <label>Avatar URL
              <input type="url" value={form.avatar_url} onChange={event => setForm(old => ({ ...old, avatar_url: event.target.value }))} placeholder="https://example.com/avatar.png" spellCheck={false}/>
            </label>
            {formError && <p className="profile-error" role="alert">{formError}</p>}
            {notice && <p className="profile-notice" role="status">{notice}</p>}
            <button className="primary-button profile-save" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save profile'}</button>
          </form>
        </div>
      </div>}

      <ProfileStats stats={stats} week={profile?.stats.week}/>

      <Achievements input={{
        lessons: progress.lessons,
        completed: progress.completed,
        bestWpm: progress.bestWpm,
        xp: progress.xp,
        streak: streakSummary(progress.dates).current,
      }}/>

      {profile && <section className="profile-share" aria-labelledby="profile-share-title">
        <h2 id="profile-share-title">Share profile</h2>
        <p>{shareLink ? 'Anyone with this link can see your stats.' : 'Make your profile public to share a link to it.'}</p>
        {shareLink && <div className="profile-share-row">
          <input readOnly value={shareLink} aria-label="Public profile link" onFocus={event => event.currentTarget.select()}/>
          <button className="profile-share-button" type="button" onClick={copyShareLink}>Copy link</button>
          <a className="profile-share-open" href={shareLink} target="_blank" rel="noreferrer">View</a>
        </div>}
        {shareNotice && <p className="profile-notice" role="status">{shareNotice}</p>}
      </section>}

      {!signedIn && <div className="profile-signin">
        <p>Sign in to claim a handle and keep these stats across your devices.</p>
        <button className="primary-button" type="button" onClick={signIn}>Log in or sign up</button>
      </div>}

      {signedIn && !profile && !loading && !loadError && <p className="profile-error" role="alert">Your profile is not available right now.</p>}

      {(progress.legacyCourse || progress.previousCourse) && <section className="profile-history">
        <h2>Course history</h2>
        {progress.legacyCourse && <p>Previous course: {progress.legacyCourse.completed} of 6 levels completed.{progress.legacyCourse.stars.some(Boolean) && ` Best stars: ${progress.legacyCourse.stars.map((stars, index) => stars ? `level ${index + 1}: ${stars}` : null).filter(Boolean).join(', ')}.`}</p>}
        {progress.previousCourse && <details className="previous-course"><summary>Previous chapter course: {progress.previousCourse.completed} of 39 levels completed</summary><p>{progress.previousCourse.stars.some(Boolean) ? progress.previousCourse.stars.map((stars, index) => stars ? `Level ${index + 1}: ${stars} star${stars === 1 ? '' : 's'}` : null).filter(Boolean).join(' · ') : 'No star ratings were recorded.'}</p></details>}
      </section>}
    </motion.section>
  </main>
}
