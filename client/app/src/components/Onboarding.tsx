import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Icon } from './Icon'
import { Mascot } from './Mascot'
import { EASE } from '../motion/tokens'
import type { Progress } from '../progress'
import {
  PLACEMENT_TEXT,
  defaultOnboardingState,
  goalMinutes,
  placementFromSample,
  placementFromWpm,
  readOnboarding,
  shouldShowOnboarding,
  writeOnboarding,
  type OnboardingExperience,
  type OnboardingGoal,
  type PlacementResult,
} from '../onboarding.ts'
import './Onboarding.css'

type Step = 'welcome' | 'goal' | 'experience' | 'placement' | 'result'

const GOALS: { id: OnboardingGoal; title: string; detail: string }[] = [
  { id: 'casual', title: 'Casual', detail: '5 minutes a day' },
  { id: 'steady', title: 'Steady', detail: '10 minutes a day' },
  { id: 'serious', title: 'Serious', detail: '15 minutes a day' },
]

const EXPERIENCES: { id: OnboardingExperience; title: string; detail: string }[] = [
  { id: 'new', title: 'New to typing', detail: 'I am still learning the keys.' },
  { id: 'some', title: 'Know the basics', detail: 'I can type, but I want to be faster.' },
  { id: 'confident', title: 'Confident typist', detail: 'I want to polish speed and accuracy.' },
]

export function Onboarding({ progress, signedIn, signIn, startLesson }: {
  progress: Progress
  signedIn: boolean
  signIn: () => void
  startLesson: (index: number) => void
}) {
  const [step, setStep] = useState<Step>('welcome')
  const [goal, setGoal] = useState<OnboardingGoal>('steady')
  const [experience, setExperience] = useState<OnboardingExperience>('new')
  const [sample, setSample] = useState('')
  const [placementStarted, setPlacementStarted] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [placement, setPlacement] = useState<PlacementResult | null>(null)
  const [done, setDone] = useState(false)
  const startedAt = useRef<number | null>(null)
  const saved = useMemo(() => readOnboarding(), [])
  const visible = !done && shouldShowOnboarding(progress, saved)

  useEffect(() => {
    if (step !== 'placement' || startedAt.current === null) return
    const timer = window.setInterval(() => setElapsedMs(performance.now() - (startedAt.current ?? performance.now())), 100)
    return () => window.clearInterval(timer)
  }, [step])

  if (!visible) return null

  function changeSample(value: string) {
    if (startedAt.current === null && value.length > 0) {
      startedAt.current = performance.now()
      setPlacementStarted(true)
    }
    setSample(value.slice(0, PLACEMENT_TEXT.length))
  }

  function checkPlacement() {
    const elapsed = startedAt.current === null ? 0 : performance.now() - startedAt.current
    setPlacement(placementFromSample(sample, elapsed, experience))
    setStep('result')
  }

  function skipPlacement() {
    setPlacement(placementFromWpm(0, experience))
    setStep('result')
  }

  function finish(startIndex: number | null) {
    const chosen = placement ?? placementFromWpm(0, experience)
    writeOnboarding({
      ...defaultOnboardingState(),
      completed: true,
      goal,
      experience,
      placementWpm: placement ? placement.wpm : null,
      recommendedIndex: chosen.recommendedIndex,
      completedAt: new Date().toISOString(),
    })
    setDone(true)
    if (startIndex !== null) startLesson(startIndex)
  }

  const stepNumber = step === 'welcome' ? 0 : step === 'goal' ? 1 : step === 'experience' ? 2 : step === 'placement' ? 3 : 4

  return <motion.section className="onboarding-card" aria-labelledby="onboarding-title" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
    <div className="onboarding-top">
      <span className="onboarding-eyebrow">Getting started · Step {Math.max(1, stepNumber)} of 4</span>
      <button type="button" className="onboarding-skip" onClick={() => finish(null)}>Skip</button>
    </div>
    <div className="onboarding-progress" aria-hidden="true"><span style={{ width: `${Math.max(1, stepNumber) / 4 * 100}%` }}/></div>

    {step === 'welcome' && <div className="onboarding-body onboarding-welcome">
      <Mascot small/>
      <div>
        <h2 id="onboarding-title">Welcome to Rugo</h2>
        <p>Short typing lessons, a daily league, and a path that grows with you. Answer two quick questions and we will pick a starting point.</p>
        <div className="onboarding-actions">
          <button type="button" className="onboarding-primary" onClick={() => setStep('goal')}>Get started</button>
          <button type="button" className="onboarding-secondary" onClick={() => finish(null)}>I will explore first</button>
        </div>
      </div>
    </div>}

    {step === 'goal' && <div className="onboarding-body">
      <h2 id="onboarding-title">How much time do you want to practice?</h2>
      <p>This sets your daily goal. You can change it later by practicing at your own pace.</p>
      <div className="onboarding-options" role="radiogroup" aria-label="Daily practice goal">
        {GOALS.map(option => <button key={option.id} type="button" role="radio" aria-checked={goal === option.id} className={`onboarding-option ${goal === option.id ? 'is-selected' : ''}`} onClick={() => setGoal(option.id)}>
          <strong>{option.title}</strong><span>{option.detail}</span>
        </button>)}
      </div>
      <div className="onboarding-actions">
        <button type="button" className="onboarding-primary" onClick={() => setStep('experience')}>Continue</button>
        <button type="button" className="onboarding-secondary" onClick={() => setStep('welcome')}>Back</button>
      </div>
    </div>}

    {step === 'experience' && <div className="onboarding-body">
      <h2 id="onboarding-title">How comfortable are you with typing?</h2>
      <p>We use this with the placement check to suggest a chapter.</p>
      <div className="onboarding-options" role="radiogroup" aria-label="Typing experience">
        {EXPERIENCES.map(option => <button key={option.id} type="button" role="radio" aria-checked={experience === option.id} className={`onboarding-option ${experience === option.id ? 'is-selected' : ''}`} onClick={() => setExperience(option.id)}>
          <strong>{option.title}</strong><span>{option.detail}</span>
        </button>)}
      </div>
      <div className="onboarding-actions">
        <button type="button" className="onboarding-primary" onClick={() => setStep('placement')}>Continue to placement</button>
        <button type="button" className="onboarding-secondary" onClick={() => setStep('goal')}>Back</button>
      </div>
    </div>}

    {step === 'placement' && <div className="onboarding-body">
      <h2 id="onboarding-title">Quick placement check</h2>
      <p>Type this sentence at your normal speed. The timer starts with your first key. This check is optional and does not change your progress.</p>
      <div className="onboarding-sample" aria-label="Placement sentence">{PLACEMENT_TEXT}</div>
      <label className="onboarding-label" htmlFor="onboarding-placement-input">Type the sentence</label>
      <textarea id="onboarding-placement-input" className="onboarding-input" value={sample} onChange={event => changeSample(event.target.value)} rows={3} spellCheck={false} autoCapitalize="off" autoComplete="off" placeholder="Start typing here…"/>
      <div className="onboarding-placement-meta"><span>{sample.length} / {PLACEMENT_TEXT.length} characters</span><span>{!placementStarted ? 'Timer starts on your first key' : `${(elapsedMs / 1000).toFixed(1)}s`}</span></div>
      <div className="onboarding-actions">
        <button type="button" className="onboarding-primary" onClick={checkPlacement} disabled={sample.length === 0}>See my starting point</button>
        <button type="button" className="onboarding-secondary" onClick={skipPlacement}>Skip check</button>
        <button type="button" className="onboarding-secondary" onClick={() => { setStep('experience'); setPlacementStarted(false); setSample(''); setElapsedMs(0); startedAt.current = null }}>Back</button>
      </div>
    </div>}

    {step === 'result' && placement && <div className="onboarding-body">
      <span className="onboarding-result-icon" aria-hidden="true"><Icon name="target" size={28}/></span>
      <h2 id="onboarding-title">Your starting point</h2>
      <p>{placement.reason}</p>
      <div className="onboarding-result-grid">
        <div><strong>{placement.label}</strong><span>Recommended start</span></div>
        <div><strong>{placement.wpm} WPM</strong><span>{placement.accuracy}% accuracy</span></div>
        <div><strong>{goalMinutes(goal)} min</strong><span>Daily goal</span></div>
      </div>
      {!signedIn && <p className="onboarding-note">Log in or sign up to start the recommended lesson and keep progress across devices.</p>}
      <div className="onboarding-actions">
        <button type="button" className="onboarding-primary" onClick={() => finish(placement.recommendedIndex)}>Start recommended lesson</button>
        <button type="button" className="onboarding-secondary" onClick={() => finish(0)}>Start from the beginning</button>
        <button type="button" className="onboarding-secondary" onClick={() => finish(null)}>Just show me the path</button>
      </div>
      {!signedIn && <button type="button" className="onboarding-link" onClick={signIn}>Log in or sign up</button>}
    </div>}
  </motion.section>
}
