import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { Mascot } from '../components/Mascot'
import { AnimatedNumber } from '../motion/AnimatedNumber'
import { EASE } from '../motion/tokens'
import { fetchPublicProfile, type PublicProfile } from '../profileApi'
import { publicProfilePath } from '../publicProfile'
import './ProfilePage.css'
import './PublicProfilePage.css'

type ProfileView =
  | { status: 'loading' }
  | { status: 'ready'; profile: PublicProfile }
  | { status: 'not_found' }
  | { status: 'unavailable' }

export function PublicProfilePage({ handle }: { handle: string }) {
  const [view, setView] = useState<ProfileView>({ status: 'loading' })

  useEffect(() => {
    let active = true
    fetchPublicProfile(handle).then(result => {
      if (!active) return
      if ('profile' in result) setView({ status: 'ready', profile: result.profile })
      else setView({ status: result.error })
    })
    return () => { active = false }
  }, [handle])

  useEffect(() => {
    if (view.status !== 'ready') return
    const previous = document.title
    document.title = `${view.profile.display_name} (@${view.profile.handle}) · Rugo`
    return () => { document.title = previous }
  }, [view])

  return <main className="public-profile">
    <header className="public-profile-top">
      <a className="public-profile-brand" href="/">
        <Mascot small/>
        <span>Rugo</span>
      </a>
      <a className="public-profile-home" href="/">Practice typing</a>
    </header>

    <motion.section className="activity-card profile-card public-profile-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
      {view.status === 'loading' && <p className="profile-loading" role="status">Loading profile…</p>}

      {view.status === 'not_found' && <div className="public-profile-empty">
        <span className="profile-eyebrow">Public profile</span>
        <h1>Profile not available</h1>
        <p>This profile is private or no longer exists.</p>
        <a className="primary-button" href="/">Go to Rugo</a>
      </div>}

      {view.status === 'unavailable' && <div className="public-profile-empty">
        <span className="profile-eyebrow">Public profile</span>
        <h1>Could not load this profile</h1>
        <p>Please try again in a moment.</p>
        <a className="primary-button" href={publicProfilePath(handle)}>Try again</a>
      </div>}

      {view.status === 'ready' && <>
        <header className="profile-head">
          <div className="profile-avatar" aria-hidden="true">
            {view.profile.avatar_url ? <img src={view.profile.avatar_url} alt="" referrerPolicy="no-referrer"/> : (view.profile.display_name.trim().charAt(0).toUpperCase() || 'Y')}
          </div>
          <div className="profile-identity">
            <span className="profile-eyebrow">Public profile</span>
            <h1>{view.profile.display_name}</h1>
            <span className="profile-handle">@{view.profile.handle}</span>
          </div>
        </header>

        <div className="profile-stat-grid">
          {[
            { label: 'LEVELS', value: view.profile.stats.levels_cleared },
            { label: 'TOTAL XP', value: view.profile.stats.xp },
            { label: 'LESSONS', value: view.profile.stats.lessons },
            { label: 'BEST WPM', value: view.profile.stats.best_wpm },
          ].map(stat => <div className="profile-stat" key={stat.label}>
            <strong><AnimatedNumber value={stat.value}/></strong>
            <span>{stat.label}</span>
          </div>)}
        </div>

        <div className="profile-week">
          <span>This week</span>
          <strong><AnimatedNumber value={view.profile.stats.week.lessons}/> lessons</strong>
          <strong><AnimatedNumber value={view.profile.stats.week.xp}/> XP</strong>
          <strong><AnimatedNumber value={view.profile.stats.week.best_wpm}/> best WPM</strong>
        </div>

        <footer className="public-profile-footer">
          <p>Want a profile of your own? Practice typing with Rugo.</p>
          <a className="primary-button" href="/">Start typing</a>
        </footer>
      </>}
    </motion.section>
  </main>
}
