import { AnimatePresence, motion } from 'motion/react'
import { useSound } from '../sound/SoundProvider'
import { DUR, EASE } from '../motion/tokens'
import './SoundToggle.css'

const speaker = <>
  <path d="M4 9v6h4l5 4V5L8 9H4z"/>
  <path d="M16 9a4 4 0 0 1 0 6"/>
  <path d="M19 6a8 8 0 0 1 0 12"/>
</>
const muted = <>
  <path d="M4 9v6h4l5 4V5L8 9H4z"/>
  <path d="m17 9 4 6m0-6-4 6"/>
</>

export function SoundToggle({ compact = false }: { compact?: boolean }) {
  const { enabled, toggle } = useSound()
  return <button type="button" className={`sound-toggle ${compact ? 'sound-toggle-compact' : ''}`} onMouseDown={e => { if (compact) e.preventDefault() }} onClick={toggle} aria-label={enabled ? 'Mute sound effects' : 'Enable sound effects'} aria-pressed={enabled} title={enabled ? 'Mute sound effects' : 'Enable sound effects'}>
    <AnimatePresence mode="wait" initial={false}>
      <motion.svg
        key={enabled ? 'on' : 'off'}
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        initial={{ opacity: 0, scale: .8 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: .8 }}
        transition={{ duration: DUR.instant, ease: EASE }}
      >{enabled ? speaker : muted}</motion.svg>
    </AnimatePresence>
    <span className={`sound-bars ${enabled ? 'is-playing' : ''}`} aria-hidden="true"><i/><i/><i/></span>
    {!compact && <span>Sound {enabled ? 'on' : 'off'}</span>}
  </button>
}
