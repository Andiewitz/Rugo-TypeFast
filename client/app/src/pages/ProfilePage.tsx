import { useOpeningBeat } from '../motion/openingBeat'
import { AccountMenu } from '../components/AccountMenu'
import { ProfileHeader, ShareProfile } from '../components/ProfileHeader'
import { achievementsFor } from '../achievements'
import { sprintHistory } from '../sprintPassages'
import { legacySprintBest } from '../sprint'
import { ActionDialog } from '../components/ActionDialog'
import { Mascot } from '../components/Mascot'
import { Icon } from '../components/Icon'
import { useSound } from '../sound/SoundProvider'
import { RugoLoader } from '../components/RugoLoader'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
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

export function ProfilePage({ start, userId, showSettings, accessToken, signedIn, progress, syncVersion, signIn }: {
  start: () => void
  userId: string
  showSettings: boolean
  accessToken: string | null
  signedIn: boolean
  progress: Progress
  syncVersion: number
  signIn: () => void
}) {
  const { play } = useSound()
  const opening = useOpeningBeat()
  const dirty = useRef(false)
  const [editing, setEditing] = useState(showSettings)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [form, setForm] = useState<ProfileChanges>(emptyForm)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [badges, setBadges] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const editButton = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(editing)
  const request = useRef(0)
  const [saving, setSaving] = useState(false)
  const shareLink = profile && profile.visibility === 'public' ? publicProfileURL(profile.handle, window.location.origin) : null

  // The header is inert during editing. A frame callback can run before
  // React removes that attribute, especially after an asynchronous save.
  useLayoutEffect(() => {
    if (wasEditing.current && !editing) editButton.current?.focus()
    wasEditing.current = editing
  }, [editing])

  useEffect(() => {
    if (!signedIn || !accessToken) {
      setProfile(null)
      setLoadError(null)
      return
    }
    const id = ++request.current
    let active = true
    setLoadError(null)
    fetchOwnProfile(accessToken).then(saved => {
      if (!active || id !== request.current) return
      setRefreshing(false)
      if (!saved) {
        setLoadError('Your profile could not be loaded right now. Your local progress is still here.')
        return
      }
      setProfile(saved)
      if (!dirty.current) setForm(formFrom(saved))
      cachePublicHandle(userId, saved)
    })
    return () => { active = false }
  }, [signedIn, accessToken, syncVersion, userId, refresh])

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
    setLoadError(null)
    setProfile(result.profile)
    setForm(formFrom(result.profile))
    dirty.current = false
    cachePublicHandle(userId, result.profile)
    setRefreshing(false)
    request.current++
    closeEditor()
    play('save')
    setNotice('Profile saved.')
  }

  function closeEditor() {
    setEditing(false)
    setConfirm(false)
    setFormError(null)
  }
  function cancel() {
    if (saving) return
    if (changed) setConfirm(true)
    else closeEditor()
  }

  const sprint = sprintHistory(userId)
  const legacy = legacySprintBest(userId)
  const input = { lessons: progress.lessons, completed: progress.completed, bestWpm: progress.bestWpm,
    xp: progress.xp, streak: streakSummary(progress.dates).current }
  const earned = achievementsFor(input).filter(item => item.earned)
  const local = <section className="identity-card record local">
    <h2>Sprint best</h2>
    <p>{sprint.last !== null ? sprint.best + ' WPM' : 'No fresh sprints yet'} · On this device only</p>
    {legacy > 0 && <p>Previous format · {legacy} WPM</p>}
  </section>

  if (!signedIn) return <main className="identity guest-identity">
    <section className="identity-card record">
      <Mascot mood="happy"/>
      <h1>Your practice</h1>
      <p>Sign in to create a profile and save course progress. Guest sprints stay on this device.</p>
      <button className="identity-button solid" onClick={signIn}>Log in or sign up</button>
    </section>
    {local}
  </main>

  if (opening) return <main className="identity"><RugoLoader label="Gathering your stats…"/></main>

  return <main className="identity" data-unsaved={changed}>
    <div inert={editing && !!profile}>
      <AccountMenu onOpenProfile={() => setBadges(false)}/>
      {loadError && <p role="alert">{loadError} <button className="identity-button" onClick={() => setRefresh(refresh + 1)}>Try again</button></p>}
      {!profile && !loadError && <RugoLoader label="Gathering your stats…"/>}
      {profile && <>
        <ProfileHeader person={profile}
          status={<span className="identity-status">{shareLink
            ? 'Public · League ' + (profile.show_on_leaderboard ? 'enabled' : 'off')
            : 'Private · Only you'}</span>}
          actions={<>
            <button className="identity-button solid" aria-expanded={editing} ref={editButton} onClick={() => { setEditing(true); setNotice(null) }}>Edit profile</button>
            {shareLink && <>
              <a className="identity-button" href={shareLink} target="_blank" rel="noreferrer">View as visitor</a>
              <ShareProfile key={profile.handle} handle={profile.handle}/>
            </>}
          </>}>
          <div className="identity-tabs">
            {['Overview','Achievements'].map((name,i) => <button key={name} aria-pressed={badges === !!i} onClick={() => setBadges(!!i)}>
              {name}{badges === !!i && <motion.i layoutId="profile-tab" transition={{ duration: .22, ease: 'easeInOut' }}/>}
            </button>)}
          </div>
        </ProfileHeader>
        {notice && <p role="status" className="profile-notice"><Icon name="check" size={20}/>{notice}</p>}
        <motion.div key={String(badges)} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .23, ease: EASE }}>
          {badges ? <div className="identity-card record"><Achievements input={input}/></div> : <>
            <ProfileStats stats={profile.stats} refreshing={refreshing} retry={() => { setRefreshing(true); setRefresh(v => v + 1) }}/>
            <div className="identity-grid">
              {local}
              <section className="identity-card record">
                <h2>{earned.length ? 'Highlights · Only you' : 'Your first milestone'}</h2>
                {earned.length ? <button className="identity-button" onClick={() => setBadges(true)}>★ {earned[0].title} · {earned.length} earned →</button>
                  : <button className="identity-button" onClick={start}>Start a lesson</button>}
              </section>
            </div>
      {(progress.legacyCourse || progress.previousCourse) && <section className="profile-history">
        <h2>Course history</h2>
        {progress.legacyCourse && <p>Previous course: {progress.legacyCourse.completed} of 6 levels completed.{progress.legacyCourse.stars.some(Boolean) && ` Best stars: ${progress.legacyCourse.stars.map((stars, index) => stars ? `level ${index + 1}: ${stars}` : null).filter(Boolean).join(', ')}.`}</p>}
        {progress.previousCourse && <details className="previous-course"><summary>Previous chapter course: {progress.previousCourse.completed} of 39 levels completed</summary><p>{progress.previousCourse.stars.some(Boolean) ? progress.previousCourse.stars.map((stars, index) => stars ? `Level ${index + 1}: ${stars} star${stars === 1 ? '' : 's'}` : null).filter(Boolean).join(' · ') : 'No star ratings were recorded.'}</p></details>}
      </section>}

          </>}
        </motion.div>
      </>}
    </div>
    <AnimatePresence>
    {profile && editing && <motion.form className="profile-editor"
      initial={{ opacity: 0, x: 48 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 48 }}
      transition={{ duration: .2, ease: 'easeInOut' }} aria-label="Edit profile"
      onKeyDown={e => { if (e.key === 'Escape' && !confirm) { e.preventDefault(); cancel() } }}
      onChange={() => { dirty.current = true; setNotice(null) }} onSubmit={submit}>
      <h2>Edit profile</h2>
      <fieldset disabled={saving}>
        <label>Display name
          <input autoFocus value={form.display_name} onChange={e => setForm({...form, display_name:e.target.value})} maxLength={40}/>
        </label>
        <label>Handle
          <input value={form.handle} onChange={e => setForm({...form, handle:e.target.value})} maxLength={20} autoComplete="off" spellCheck={false}/>
        </label>
        {!handlePattern.test(form.handle) ? <p>Use 3–20 lowercase letters, numbers or underscores.</p> :
          form.handle !== profile.handle && <p>Your old link will stop working. The old handle will be available to others.</p>}
        <details>
          <summary>Use an image link</summary>
          <label>Avatar URL
            <input type="url" value={form.avatar_url} onChange={e => setForm({...form,avatar_url:e.target.value})} placeholder="https://example.com/avatar.png"/>
          </label>
          <p>Leave blank to use your initial.</p>
        </details>
        <label>Visibility
          <select value={form.visibility} onChange={e => setForm({...form,
            visibility:e.target.value === 'public' ? 'public' : 'private',
            show_on_leaderboard:e.target.value === 'public' && form.show_on_leaderboard })}>
            <option value="private">Private</option>
            <option value="public">Public</option>
          </select>
        </label>
        <p>{form.visibility === 'private' ? 'Only you can see your profile. Saving removes you from the league.' :
          'Anyone with your link can see your name, handle, picture and course records, including this week.'}</p>
        <label className="identity-check">
          <input type="checkbox" disabled={form.visibility === 'private'} checked={form.show_on_leaderboard} onChange={e => setForm({...form,show_on_leaderboard:e.target.checked})}/>
          Show me on leaderboards
        </label>
      </fieldset>
      {formError && <p role="alert">{formError}</p>}
      <footer>
        <button type="button" disabled={saving} className="identity-button" onClick={cancel}>Cancel</button>
        <button className="identity-button solid" type="submit" disabled={saving || !changed}>{saving ? 'Saving…' : 'Save profile'}</button>
      </footer>
    </motion.form>}
    </AnimatePresence>
    <ActionDialog open={confirm} warning title="Discard your edits?" message="Your saved profile will stay as it was."
      cancelLabel="Keep editing" onCancel={() => setConfirm(false)}>
      <button className="run-discard" onClick={() => {
        if (profile) setForm(formFrom(profile))
        dirty.current = false
        closeEditor()
      }}>Discard changes</button>
    </ActionDialog>
  </main>
}
