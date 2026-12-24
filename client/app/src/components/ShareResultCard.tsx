import { useAuth } from '../auth/AuthProvider'
import { accountStorage } from '../accountStorage.ts'
import { useState } from 'react'
import { Icon } from './Icon'
import { copyText, inviteLink, readCachedHandle, resultShareText, shareResult, type ShareResultInput } from '../share.ts'
import './ShareResultCard.css'

type ShareState = 'idle' | 'shared' | 'copied' | 'cancelled' | 'failed' | 'invite-copied' | 'invite-failed'

export function ShareResultCard(input: ShareResultInput) {
  const [state, setState] = useState<ShareState>('idle')
  const { user } = useAuth()
  const handle = user ? readCachedHandle(accountStorage(user.id)) : null
  const link = inviteLink(typeof window !== 'undefined' ? window.location.origin : 'https://rugo.local', handle)
  const text = resultShareText(input)

  async function share() {
    const outcome = await shareResult(text)
    setState(outcome)
  }

  async function copyInvite() {
    const copied = await copyText(link)
    setState(copied ? 'invite-copied' : 'invite-failed')
  }

  const message = state === 'shared' ? 'Shared!'
    : state === 'copied' ? 'Result copied to your clipboard.'
      : state === 'cancelled' ? 'Share cancelled.'
        : state === 'failed' ? 'Sharing is not available here. Copy the invite link instead.'
          : state === 'invite-copied' ? 'Invite link copied.'
            : state === 'invite-failed' ? 'Could not copy the link. Select it and copy it manually.'
              : ''

  return <section className="share-card" aria-labelledby="share-result-title">
    <div className="share-card-head">
      <span className="share-card-icon" aria-hidden="true"><Icon name="star" size={22}/></span>
      <div>
        <h2 id="share-result-title">Share your result</h2>
        <p>Send a clean result card or invite a friend to Rugo.</p>
      </div>
    </div>
    <div className="share-card-preview" aria-label="Result summary">
      <strong>{input.lessonName}</strong>
      <span>{Math.round(input.wpm)} WPM · {Math.round(input.accuracy)}% accuracy · {Math.min(3, Math.max(0, Math.round(input.stars)))}/3 stars</span>
    </div>
    <div className="share-card-actions">
      <button type="button" className="share-primary" onClick={() => { void share() }}>Share result</button>
      <button type="button" className="share-secondary" onClick={() => { void copyInvite() }}>Copy invite link</button>
    </div>
    <p className="share-card-link" title={link}>{link}</p>
    {message && <p className={`share-card-status ${state === 'failed' || state === 'invite-failed' ? 'is-error' : ''}`} role="status">{message}</p>}
  </section>
}
