import { useOpeningBeat } from '../motion/openingBeat'
import { ProfileHeader, ShareProfile } from '../components/ProfileHeader'
import { RugoLoader } from '../components/RugoLoader'
import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { Mascot } from '../components/Mascot'
import { ProfileStats } from '../components/ProfileStats'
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
  const opening = useOpeningBeat()
  const [refresh, setRefresh] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [response, setResponse] = useState<ProfileView>({ status: 'loading' })

  const view: ProfileView = opening ? { status: 'loading' } : response
  useEffect(() => {
    let active = true
    fetchPublicProfile(handle).then(result => {
      if (!active) return
      setRefreshing(false)
      if ('profile' in result) setResponse({ status: 'ready', profile: result.profile })
      else setResponse({ status: result.error })
    })
    return () => { active = false }
  }, [handle, refresh])

  useEffect(() => {
    if (response.status !== 'ready') return
    const previous = document.title
    document.title = `${response.profile.display_name} (@${response.profile.handle}) · Rugo`
    return () => { document.title = previous }
  }, [response])

  return <main className="public-profile">
    <header className="public-profile-top">
      <a className="public-profile-brand" href="/">
        <Mascot small/>
        <span>Rugo</span>
      </a>
    </header>

    <motion.section className="identity public-profile-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
      {view.status === 'loading' && <RugoLoader label="Finding this typist…"/>}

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
        <ProfileHeader person={view.profile} actions={<ShareProfile handle={view.profile.handle} visitor/>}/>
        <ProfileStats stats={view.profile.stats} refreshing={refreshing} retry={() => { setRefreshing(true); setRefresh(v => v + 1) }}/>

        <footer className="public-profile-footer">
          <p>Want a profile of your own? Practice typing with Rugo.</p>
          <a className="primary-button" href="/">Start typing</a>
        </footer>
      </>}
    </motion.section>
  </main>
}
