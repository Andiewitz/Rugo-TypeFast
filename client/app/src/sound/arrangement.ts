import type { Character } from '../components/Mascot'
import type { RugoMood } from '../components/mascot/expressions'

export type CoachCue = 'launch' | 'cheer' | 'success'
  | { kind: 'greet'; coach: Character; mood?: RugoMood }
  | { kind: 'join'; coach: Character }

export type Instrument = 'cello' | 'harp' | 'marimba' | 'bell' | 'ocarina' | 'mbira'
  | 'block' | 'shaker' | 'cajon' | 'flute'

// Times are seconds on the audio clock. Pitch is a MIDI note, scoop is the
// starting offset in semitones. Percussion plays at its recorded speed on 60.
export type Note = (voice: Instrument, at: number, pitch: number, gain: number, duration: number, scoop?: number) => void

const leads = {
  Rugo: 'cello', Sauria: 'harp', Dai: 'ocarina', Pachi: 'mbira', Galileo: 'flute',
} as const satisfies Record<Character, Instrument>

// The couple share D–A–D, with a low downbeat for Rugo and a harp pickup for Sauria.
function hello(coach: Character, play: Note) {
  switch (coach) {
    case 'Rugo':
      play('cajon', 0, 60, .22, .17)
      play('cello', 0, 50, .24, .23)
      play('marimba', .025, 62, .083, .2)
      play('cello', .145, 57, .2, .2)
      play('cello', .254, 62, .21, .235)
      break
    case 'Sauria':
      play('harp', 0, 62, .17, .27)
      play('harp', .082, 69, .16, .24)
      play('harp', .222, 74, .155, .31)
      play('bell', .244, 81, .048, .32)
      break
    case 'Dai':
      play('marimba', 0, 59, .125, .24)
      play('ocarina', .04, 66, .106, .14, -2.2)
      play('marimba', .219, 62, .1, .28)
      play('ocarina', .228, 69, .096, .226, -1.4)
      break
    case 'Pachi':
      play('mbira', 0, 71, .205, .16)
      play('block', .091, 57, .13, .09)
      play('mbira', .14, 66, .184, .145)
      // The frames click back into place halfway through the 680 ms gesture.
      play('block', .328, 68, .125, .063)
      play('mbira', .336, 74, .224, .22)
      play('bell', .34, 86, .037, .16)
      break
    case 'Galileo':
      play('shaker', 0, 51, .21, .162)
      play('cajon', .012, 65, .178, .083)
      play('marimba', .025, 57, .092, .135)
      play('cajon', .111, 70, .164, .076)
      play('marimba', .12, 64, .105, .137)
      play('flute', .185, 76, .105, .18, -4.5)
      play('shaker', .21, 62, .16, .095)
  }
}

// The same question or answer sits in each coach's own register.
function reaction(coach: Character, mood: RugoMood, play: Note) {
  if (mood === 'happy') return hello(coach, play)
  const root = coach === 'Rugo' ? 50 : coach === 'Galileo' || coach === 'Pachi' ? 71 : 62
  const say = (at: number, step: number, length: number, bend = 0) =>
    play(leads[coach], at, root + step, coach === 'Rugo' || coach === 'Pachi' ? .21 : .118, length, bend)
  switch (mood) {
    case 'thinking': say(0, 4, .12); say(.215, 2, .24, -.6); break
    case 'curious': say(0, 0, .14); say(.125, 7, .185, -2); break
    case 'surprised': say(0, 9, .125, -5); say(.107, 4, .09); break
    case 'proud': say(0, 4, .16); say(.122, 7, .32); play('bell', .166, 81, .04, .28); break
    case 'celebrate': hello(coach, play); play('harp', .385, 78, .11, .31); break
    default: say(0, 2, .12); say(.083, 0, .235)
  }
}

export function arrange(cue: CoachCue, current: Character, play: Note) {
  if (typeof cue === 'object') {
    if (cue.kind === 'greet') return reaction(cue.coach, cue.mood ?? 'happy', play)
    // Confirmation answers the preview instead of repeating the whole call.
    reaction(cue.coach, 'proud', play)
    return
  }
  // RugoJump.css lifts at 140 ms, peaks at 390 ms and lands at 635 ms.
  if (cue === 'launch') {
    play('shaker', 0, 52, .155, .16)
    play('marimba', .026, 57, .093, .18)
    play('harp', .14, 62, .138, .27)
    play('harp', .231, 66, .13, .28)
    play('harp', .31, 69, .129, .27)
    play('bell', .39, 81, .04, .31)
  } else {
    hello(current, play)
    play('harp', .39, 74, .104, .27)
    play('bell', .475, 78, .052, .26)
  }
  play('cajon', .635, 60, .176, .155)
  play('cello', .635, 50, .159, .29)
  if (cue === 'cheer') play('marimba', .654, 62, .085, .226)
  if (cue !== 'success') return

  // Save the full ensemble for finishing a level or practice session.
  play('marimba', .635, 62, .115, .21)
  play('harp', .724, 66, .13, .31)
  play('harp', .809, 69, .13, .32)
  play('cello', .91, 50, .18, .45)
  play('harp', .917, 74, .152, .45)
  play('ocarina', .932, 78, .078, .24, -1.3)
  play('bell', 1.013, 81, .057, .41)
  play('bell', 1.122, 86, .038, .39)
}
