import type { RetrySummary } from './aggregateRounds'
import { useEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import { motion } from 'motion/react'
import { Meadow } from '../Meadow'
import { RugoJump } from '../RugoJump'
import { Coach } from '../coach/Coach'
import { lessons } from '../../curriculum'
import { Icon } from '../Icon'
import { SoundToggle } from '../SoundToggle'
import { SpeedChart } from './SpeedChart'
import { ShareResultCard } from '../ShareResultCard'
import { DailyLoopCard } from './DailyLoopCard'
import type { DailyLoopSummary } from '../../dailyLoop.ts'
import { AnimatedNumber } from '../../motion/AnimatedNumber'
import { DUR, EASE, SPRING } from '../../motion/tokens'
import { starsFor } from './stars'
import { describeKey, mostMissedKey } from './mistakes'
import type { LessonResultData } from './useTypingLesson'
import './LessonResult.css'

const confettiColors = ['#ffc93c', '#ff6b6b', '#3ddc97', '#6c4dff', '#ff9c4a', '#7ad9ff']
const confettiPieces = Array.from({ length: 10 }, (_, i) => ({
  left: (i * 37 + 8) % 92,
  delay: i * 60,
  duration: 900 + (i % 4) * 140,
  rotate: (i * 47) % 360,
  color: confettiColors[i % confettiColors.length],
  round: i % 3 === 0,
}))

export function LessonResult({ round = 0, onRehearse, retries, index, maxMistakes, goalWpm, xpReward, bestBefore, result, onRetry, onContinue, onNext, retryRound = false, streak, todayLessons, leagueRank, daily, onOpenQuests, onOpenLeagues }: { round?: number; onRehearse?: () => void; retries?: RetrySummary; index: number; maxMistakes: number; goalWpm: number; xpReward: number; bestBefore: number; result: LessonResultData; onRetry: () => void; onContinue: () => void; onNext?: () => void; retryRound?: boolean; streak?: number; todayLessons?: number; leagueRank?: number | null; daily?: DailyLoopSummary | null; onOpenQuests?: () => void; onOpenLeagues?: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (result.passed) heading.current?.focus({preventScroll:true})
  }, [result.passed])
  const failedMistakes = Object.values(retries?.mistakes ?? {}).reduce((sum, n) => sum + n, 0)
  const stars = starsFor(result.passed, result.accuracy)
  const missedKey = mostMissedKey(retries?.mistakes ?? {}) ?? mostMissedKey(result.mistakes)
  const newBest = result.passed && result.wpm > bestBefore
  const title = result.passed ? `Level ${lessons[index].levelIndex + 1} cleared!` : 'Let’s try that again'
  const message = result.reason === 'mistakes'
    ? `You made ${result.mistakeCount} mistakes. Aim for ${maxMistakes} or fewer.`
    : !result.passed ? `You reached ${result.wpm} WPM. Aim for ${goalWpm} WPM.`
    : retries?.count ? `You kept going! ${retries.count} ${retries.count === 1 ? 'retry' : 'retries'} · ${failedMistakes} mistakes on earlier attempts`
    : result.accuracy === 100 ? 'Every letter right. Beautiful work!' : newBest ? 'Your fastest lesson yet!' : 'You finished all ten rounds!'
  const tip = result.reason === 'mistakes' ? (missedKey ? `Take it slowly with ${describeKey(missedKey)}, then try again.` : 'Take your time and try again.') : !result.passed ? `${result.accuracy === 100 ? 'Every key was right. ' : ''}Try the same line without a timer. Read one word ahead to keep a steady pace.` : missedKey ? `Give ${describeKey(missedKey)} some extra practice. You can retry this lesson anytime.` : stars < 3 ? `Hit 98% accuracy to earn 3 stars. You were ${98-result.accuracy}% away.` : 'Perfectly focused! You earned all 3 stars.'

  return <motion.main className={result.passed ? "result-screen" : "result-screen retry-screen"} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: DUR.base, ease: EASE }}>
    <Meadow/>
    <button type="button" className="result-exit" aria-label="Close results" onClick={onContinue}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg></button>
    <div className="result-sound"><SoundToggle compact/></div>
    <div className="result-content">
      <section className="result-celebration">
        {result.passed && <div className="result-confetti" aria-hidden="true">{confettiPieces.map((piece, i) => <i key={i} className={piece.round ? 'is-round' : ''} style={{ '--left': `${piece.left}%`, '--delay': `${piece.delay}ms`, '--duration': `${piece.duration}ms`, '--rotate': `${piece.rotate}deg`, background: piece.color } as CSSProperties} />)}</div>}
        {result.passed ? <RugoJump/> : <motion.div className="result-rugo" initial={{ opacity: 0, scale: .55, y: 18 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ ...SPRING.bouncy, delay: .05 }}><Coach mood="encourage"/></motion.div>}
        {result.passed && <div className="result-stars" aria-label={`${stars} out of 3 stars`}>{[1,2,3].map(n=><Icon key={n} name="star" size={46} className={n <= stars ? 'result-star-earned' : 'result-star-empty'}/>)}</div>}
        {!result.passed && <strong className="retry-status">Round {round + 1} of 10 · {round} passed</strong>}
        <motion.h1 ref={heading} tabIndex={-1} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.base, ease: EASE, delay: .22 }}>{title}</motion.h1>
        <motion.p initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.base, ease: EASE, delay: .3 }}>{message}</motion.p>
      </section>
      {!result.passed ? <div className="retry-coaching">
        {missedKey && <kbd>{describeKey(missedKey)}</kbd>}
        <p>{tip}</p>
      </div> : <div className="result-detail">
        <div className="result-stats">
          <motion.div className="result-stat result-stat-speed" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.soft, delay: .34 }}>
            <span>{newBest ? 'New best' : 'Speed'}</span><div><strong><AnimatedNumber value={result.wpm}/></strong><small>WPM</small></div>
          </motion.div>
          <motion.div className="result-stat result-stat-accuracy" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.soft, delay: .4 }}>
            <span>{retries?.count ? "Scored accuracy" : "Accuracy"}</span><div><strong><AnimatedNumber value={result.accuracy}/>%</strong><small>{result.mistakeCount === 1 ? "1 mistake" : `${result.mistakeCount} mistakes`}</small></div>
          </motion.div>
          <motion.div className="result-stat result-stat-xp" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.soft, delay: .46 }}>
            <span>{daily?.sync === "rejected" ? "XP unsaved" : daily && daily.sync !== "confirmed" ? "XP pending" : "XP earned"}</span><div><strong>+<AnimatedNumber value={result.passed ? xpReward : 0}/></strong><small>XP</small></div>
            {result.passed && xpReward > 0 && (!daily || daily.sync === "confirmed") && <motion.span className="result-xp-float" aria-hidden="true" initial={{ opacity: 0, y: 6 }} animate={{ opacity: [0, 1, 1, 0], y: -4, scale: [0.8, 1.08, 1, 1] }} transition={{ duration: 1.4, delay: .9, ease: 'easeOut' }}>+{xpReward} XP</motion.span>}
          </motion.div>
        </div>
        {daily && <DailyLoopCard daily={daily} onOpenQuests={onOpenQuests} onOpenLeagues={onOpenLeagues}/>}
        {retries?.count ? <p className="retry-note">Scores cover passed rounds. Total active time including retries · {Math.round(result.seconds + retries.seconds)}s</p> : null}
        <details className="result-more">
          <summary>Lesson details &amp; sharing</summary>
          <motion.section className="result-chart-card" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.soft, delay: .5 }}>
            <div className="result-chart-heading"><h2>{retryRound ? 'Your speed this round' : 'Your speed this lesson'}</h2><span>{Math.round(result.seconds)}s elapsed</span></div>
            <SpeedChart samples={result.samples} goal={goalWpm}/>
          </motion.section>
          <motion.div className="result-tip" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.soft, delay: .56 }}><Icon name="star" size={25}/><span>{tip}</span></motion.div>
          {result.passed && <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.soft, delay: .68 }}>
            <ShareResultCard lessonName={lessons[index].name} wpm={result.wpm} accuracy={result.accuracy} stars={stars} streak={streak ?? daily?.streak} todayLessons={todayLessons ?? daily?.todayLessons} leagueRank={leagueRank ?? daily?.leagueRank}/>
          </motion.div>}
        </details>
      </div>}
    </div>
    <footer className="result-actions">
      {result.passed && onNext && <button type="button" onClick={onContinue}>Done for today</button>}
      {onRehearse && <button type="button" onClick={onRehearse}>Practice untimed</button>}
      <button type="button" className="result-retry" onClick={result.passed ? onRetry : onContinue}>
        {!result.passed ? 'Leave lesson' : stars < 3 ? 'Retry for 3 stars' : 'Practice again'}
      </button>
      <button type="button" autoFocus={!result.passed} className="result-continue" onClick={result.passed ? onNext ?? onContinue : onRetry}>
        {!result.passed ? (retryRound ? 'Retry round' : 'Try again') : onNext ? <><span className="next-lesson-label">Next lesson
          <svg width="19" height="19" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M3 10h13m-5-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </span><small>{lessons[index+1]?.name}</small></> : 'Done for today'}
      </button>
    </footer>
  </motion.main>
}
