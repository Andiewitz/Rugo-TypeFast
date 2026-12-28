// The same D major pentatonic notes recur in the keys, Rugo's call and the finish.
export type SoundCue = 'tap' | 'erase' | 'mistake' | 'select' | 'open' | 'close'
  | 'combo' | 'bigCombo' | 'cheer' | 'launch' | 'success' | 'save'

const pitches = [294, 330, 370, 440, 494, 587, 659, 740, 880]
const quiet = .0001

// A short, filtered brush of air gives each key a different attack. Share one
// buffer, including at high typing rates, and read from different offsets.
export function makeVoice(ctx: AudioContext) {
  const air = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
  const samples = air.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
  let taps = 0
  let cheers = 0
  let lastKey = -1

  return (cue: SoundCue) => {
    const now = ctx.currentTime
    if (cue === 'tap' || cue === 'erase') {
      if (now - lastKey < .036) return
      lastKey = now
    }

    function envelope(at: number, peak: number, attack: number, length: number) {
      const out = ctx.createGain()
      out.gain.setValueAtTime(0, at)
      out.gain.linearRampToValueAtTime(peak, at + attack)
      out.gain.exponentialRampToValueAtTime(quiet, at + length)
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

    function breath(delay: number, frequency: number, length: number, gain: number, rise = .001) {
      const noise = ctx.createBufferSource()
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = frequency
      filter.Q.value = .9
      noise.buffer = air
      noise.connect(filter).connect(envelope(now + delay, gain, rise, length))
      noise.start(now + delay, Math.random() * .5, length + .006)
    }

    // A tuned wooden bar, with a short inharmonic overtone and a soft mallet.
    function pluck(t: number, pitch: number, level = .13, decay = .32) {
      note(t, pitch * 1.014, pitch, decay, level)
      note(t, pitch * 2, pitch * 2, decay * .59, level * .23)
      note(t, pitch * 3.92, pitch * 3.92, decay * .29, level * .13, .002)
      breath(t, 1400, .032, level * .39)
    }

    // Two different vowels, a scooped pickup and a falling answer. The second
    // syllable opens up on the crest of the leap, then the feet touch down.
    function chirp(t: number, from: number, to: number, length: number, open: boolean) {
      note(t, from, to, length, .105, .033)
      note(t, 2 * from, 2 * to, length * .89, open ? .071 : .029, .037)
      note(t, 3 * from, 3 * to, length * .67, open ? .019 : .036, .023)
      breath(t, 2100, .14, .044, .028)
    }

    function land(t: number) {
      note(t, 199, 76, .16, .15)
      breath(t, 700, .115, .15)
      pluck(t + .037, 294, .058, .18)
    }

    switch (cue) {
      case 'tap': {
        const pitch = pitches[[0, 2, 1, 3, 2, 1, 0, 3][taps++ % 8]]
        breath(0, 2350 + Math.random() * 450, .023, .083)
        note(0, pitch * 1.31, pitch, .071, .063, .002)
        note(.012, pitch * 2, pitch * 1.93, .035, .017)
        break
      }
      case 'erase':
        breath(0, 1300, .06, .09)
        note(0, 360, 191, .068, .061)
        break
      case 'mistake':
        note(0, 293, 172, .18, .12)
        note(.03, 435, 241, .13, .048)
        breath(0, 590, .12, .102)
        break
      case 'select':
        pluck(0, 494, .09, .105)
        note(.015, 220, 150, .08, .09)
        break
      case 'open':
      case 'close': {
        const opening = cue === 'open'
        breath(0, 840, .19, .114, .04)
        pluck(0, opening ? 440 : 659, .082, .15)
        pluck(.067, opening ? 659 : 440, .105, .21)
        break
      }
      case 'combo':
      case 'bigCombo':
      case 'save':
        pluck(0, 587, .102, .16)
        pluck(.07, cue === 'save' ? 740 : 880, .087, .25)
        if (cue === 'bigCombo') pluck(.14, 1175, .07, .36)
        break
      case 'launch':
        breath(0, 1080, .29, .145, .11)
        note(.04, 196, 587, .34, .127, .062)
        ;[370, 440, 587, 740].forEach((p, i) => pluck(.185 + i * .098, p, .087, .23))
        land(.64)
        break
      case 'cheer':
      case 'success': {
        const final = cue === 'success'
        const pitch = final ? 587 : [440, 494, 370][cheers++ % 3]
        pluck(0, 294)
        pluck(.081, 440)
        chirp(.135, pitch * .69, pitch * 1.17, .205, false)
        chirp(.302, pitch * 1.51, pitch, .335, true)
        pluck(.43, 880, .066, .36)
        land(.635)
        if (final) {
          ;[587, 740, 880, 1175].forEach((p, i) => pluck(.64 + .083 * i, p, .118, .54))
          note(.9, 294, 294, .68, .11, .038)
        }
      }
    }
  }
}
