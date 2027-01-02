import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useCoach } from '../components/coach/selection'
import { loadInstruments } from './instruments'
import { makeVoice, type SoundCue } from './score'

type SoundSettings = { enabled: boolean; toggle: () => void; play: (cue: SoundCue) => void }
const SoundContext = createContext<SoundSettings | null>(null)

function createInstrument() {
  const context = new AudioContext({ latencyHint: 'interactive' })
  const loading = new AbortController()
  let bank: AudioBuffer | undefined
  void loadInstruments(context, loading.signal)
    .then(decoded => { bank = decoded })
    .catch(() => { /* The score can also run entirely on oscillators. */ })
  return { context, loading, sound: makeVoice(context, () => bank) }
}

function initialSound() { try { return localStorage.getItem('rugo-sound-enabled') !== 'false' } catch { return true } }
export function SoundProvider({ children }: { children: ReactNode }) {
  const { current } = useCoach()
  const [enabled, setEnabled] = useState(initialSound)
  const muted = useRef(!enabled)
  const instrument = useRef<ReturnType<typeof createInstrument> | null>(null)
  const stop = useCallback(() => {
    const active = instrument.current
    instrument.current = null
    active?.loading.abort()
    if (active) void active.context.close().catch(() => {})
  }, [])
  useEffect(() => stop, [stop])

  const playCue = useCallback((cue: SoundCue) => {
    if (muted.current || document.hidden || navigator.userActivation?.hasBeenActive === false) return
    try {
      const { context, sound } = instrument.current ??= createInstrument()
      if (context.state !== 'running') void context.resume().catch(() => {})
      sound(cue, current)
    } catch { /* Audio support or permission must never block a key. */ }
  }, [current])
  const play = useCallback((cue: SoundCue) => { if (enabled) playCue(cue) }, [enabled, playCue])
  const toggle = useCallback(() => {
    const next = !enabled
    try { localStorage.setItem('rugo-sound-enabled', String(next)) } catch { /* Keep the in-memory preference. */ }
    muted.current = !next
    setEnabled(next)
    if (!next) stop()
    else playCue('open')
  }, [enabled, playCue, stop])

  // One activation per control, including Enter and Space. Controls with
  // their own outcome cue opt out, so a save or a cheer never double-clicks.
  useEffect(() => {
    function activated(event: MouseEvent) {
      const button = event.target instanceof Element && event.target.closest('button')
      if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true' ||
        button.closest('[data-own-sound], .sound-toggle, .first-keys')) return
      const expanded = button.getAttribute('aria-expanded')
      play(expanded === null ? 'select' : expanded === 'true' ? 'close' : 'open')
    }
    document.addEventListener('click', activated, true)
    return () => document.removeEventListener('click', activated, true)
  }, [play])

  return <SoundContext.Provider value={{ enabled, toggle, play }}>{children}</SoundContext.Provider>
}
export function useSound() {
  const sound = useContext(SoundContext)
  if (!sound) throw new Error('useSound requires SoundProvider')
  return sound
}
