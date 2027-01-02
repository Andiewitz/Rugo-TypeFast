import type { Character } from '../components/Mascot'
import { arrange, type CoachCue } from './arrangement'
import { startPhrase } from './instruments'

export type SoundCue = CoachCue | 'tap' | 'erase' | 'mistake' | 'select' | 'open' | 'close'
  | 'combo' | 'bigCombo' | 'save'

// Keep the typing path independent of sample decoding and music scheduling.
const pitches = [294, 330, 370, 440]
function makeKeys(ctx: BaseAudioContext) {
  const air = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
  const samples = air.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
  let taps = 0
  let lastKey = -1

  return (cue: 'tap' | 'erase' | 'mistake') => {
    const now = ctx.currentTime
    if (cue !== 'mistake') {
      if (now - lastKey < .036) return
      lastKey = now
    }

    function envelope(at: number, peak: number, attack: number, length: number) {
      const out = ctx.createGain()
      out.gain.setValueAtTime(0, at)
      out.gain.linearRampToValueAtTime(peak, at + attack)
      out.gain.exponentialRampToValueAtTime(.0001, at + length)
      out.gain.linearRampToValueAtTime(0, at + length + .005)
      out.connect(ctx.destination)
      return out
    }

    function note(delay: number, from: number, to: number, length: number, gain: number, attack = .005) {
      const at = now + delay
      const voice = ctx.createOscillator()
      voice.frequency.setValueAtTime(from, at)
      voice.frequency.exponentialRampToValueAtTime(to, at + length * .52)
      voice.connect(envelope(at, gain, attack, length))
      voice.start(at)
      voice.stop(at + length + .006)
    }

    function breath(frequency: number, length: number, gain: number) {
      const noise = ctx.createBufferSource()
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = frequency
      filter.Q.value = .9
      noise.buffer = air
      noise.connect(filter).connect(envelope(now, gain, .001, length))
      noise.start(now, Math.random() * .5, length + .006)
    }

    if (cue === 'tap') {
      const pitch = pitches[[0, 2, 1, 3, 2, 1, 0, 3][taps++ % 8]]
      breath(2350 + Math.random() * 450, .023, .083)
      note(0, pitch * 1.31, pitch, .071, .063, .002)
      note(.012, pitch * 2, pitch * 1.93, .035, .017)
    } else if (cue === 'erase') {
      breath(1300, .06, .09)
      note(0, 360, 191, .068, .061)
    } else {
      note(0, 293, 172, .18, .12)
      note(.03, 435, 241, .13, .048)
      breath(590, .12, .102)
    }
  }
}

export function makeVoice(ctx: BaseAudioContext, instruments: () => AudioBuffer | undefined) {
  const key = makeKeys(ctx)
  let interrupt: (() => void) | undefined
  return (cue: SoundCue, coach: Character) => {
    interrupt?.()
    interrupt = undefined
    if (cue === 'tap' || cue === 'erase' || cue === 'mistake') return key(cue)

    const phrase = startPhrase(ctx, instruments())
    const { play } = phrase
    interrupt = phrase.interrupt
    switch (cue) {
      case 'select':
        play('block', 0, 50, .087, .062)
        play('marimba', .003, 66, .08, .092)
        break
      case 'open':
      case 'close': {
        const opening = cue === 'open'
        play('shaker', 0, 51, .099, .14)
        play('harp', 0, opening ? 69 : 76, .095, .165)
        play('harp', .069, opening ? 76 : 69, .104, .21)
        break
      }
      case 'combo':
      case 'bigCombo':
      case 'save':
        play('mbira', 0, 74, .135, .15)
        play('harp', .056, cue === 'save' ? 78 : 81, .092, .2)
        if (cue === 'bigCombo') play('bell', .124, 86, .038, .29)
        break
      default:
        arrange(cue, coach, play)
    }
  }
}
