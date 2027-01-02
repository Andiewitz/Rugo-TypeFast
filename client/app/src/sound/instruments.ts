import type { Instrument, Note } from './arrangement'

// Each half-second slot ends in silence. Use measured pitch, since the source
// libraries use different octave numbering and a few instruments are detuned.
const slots: Record<Instrument, [offset: number, hz: number]> = {
  cello: [0, 147.5], harp: [.5, 587], marimba: [1, 349], bell: [1.5, 1054],
  ocarina: [2, 586.5], mbira: [2.5, 634], block: [3, 0], shaker: [3.5, 0],
  cajon: [4, 0], flute: [4.5, 660],
}

export async function loadInstruments(ctx: BaseAudioContext, signal: AbortSignal) {
  const url = new URL('./coach-instruments.flac', import.meta.url)
  const response = await fetch(url, { signal })
  if (!response.ok) return
  const bank = await ctx.decodeAudioData(await response.arrayBuffer())
  if (!signal.aborted && Math.abs(bank.duration - 5) < .001) return bank
}

// Use one gain per phrase. Fast arrow-key previews, typing after takeoff and
// a dialog opening mid-jump can all interrupt a phrase without a hard click.
export function startPhrase(ctx: BaseAudioContext, bank?: AudioBuffer) {
  const output = ctx.createGain()
  output.connect(ctx.destination)
  const start = ctx.currentTime
  const sources: AudioScheduledSourceNode[] = []

  const play: Note = (instrument, delay, pitch, peak, duration, scoop = 0) => {
    const [offset, fundamental] = slots[instrument]
    const at = start + delay
    const frequency = 440 * 2 ** ((pitch - 69) / 12)
    const rate = fundamental ? frequency / fundamental : 2 ** ((pitch - 60) / 12)
    const bend = 2 ** (scoop / 12)
    // A raised playback rate runs through the source slot sooner.
    const length = Math.min(duration, .49 / (rate * Math.max(1, bend)))
    const wind = instrument === 'ocarina' || instrument === 'flute'
    const gain = ctx.createGain()
    gain.connect(output)
    const attack = wind ? .022 : .002
    const decay = wind ? .86 : bank ? .32 : .12
    if (!bank) peak *= wind ? .65 : fundamental ? .57 : .32
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(peak, at + attack)
    gain.gain.exponentialRampToValueAtTime(peak * decay, at + length * .61)
    gain.gain.linearRampToValueAtTime(0, at + length)

    if (bank) {
      const source = ctx.createBufferSource()
      source.buffer = bank
      source.playbackRate.setValueAtTime(rate * bend, at)
      if (scoop) source.playbackRate.exponentialRampToValueAtTime(rate, at + length * .38)
      source.connect(gain)
      source.start(at, offset)
      source.stop(at + length)
      sources.push(source)
    } else {
      // Keep the same musical timing on a cold cache or unsupported codec.
      // A late decode is only used by the next gesture.
      const oscillator = ctx.createOscillator()
      oscillator.type = instrument === 'cello' || instrument === 'mbira' ? 'triangle' : 'sine'
      const tone = fundamental ? frequency : (instrument === 'cajon' ? 115 : 930) * rate
      oscillator.frequency.setValueAtTime(tone * bend, at)
      oscillator.frequency.exponentialRampToValueAtTime(fundamental ? tone : tone * .42, at + length * .38)
      oscillator.connect(gain)
      oscillator.start(at)
      oscillator.stop(at + length)
      sources.push(oscillator)
    }
  }

  function interrupt() {
    const now = ctx.currentTime
    output.gain.setTargetAtTime(0, now, .004)
    for (const source of sources) source.stop(now + .024)
  }

  return { play, interrupt }
}
