import { GuidedSample } from './GuidedSample'
import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { useAuth } from '../auth/AuthProvider'
import { useSound } from '../sound/SoundProvider'
import { Mascot } from './Mascot'
import { SoundToggle } from './SoundToggle'
import { Icon } from './Icon'
import { Meadow } from './Meadow'
import {
  PLACEMENT_TEXT, defaultOnboardingState, goalMinutes, placementFromSample,
  placementFromWpm, type OnboardingState, type OnboardingGoal, type OnboardingExperience,
} from '../onboarding'
import './Onboarding.css'

const steps = ['welcome', 'keys', 'experience', 'placement', 'sample', 'goal', 'result'] as const
type Step = typeof steps[number]
const experienceOptions = [
  ['new', 'I’m new to typing', 'Show me where to put my fingers.'],
  ['some', 'I know the basics', 'I’d like to type faster.'],
  ['confident', 'I’m comfortable typing', 'Help me fine-tune my accuracy.'],
] as const
const goals = [['casual', 'A quick warm-up'], ['steady', 'A steady habit'], ['serious', 'An extra challenge']] as const

function FirstKeys({ next }: { next: () => void }) {
  const [count, setCount] = useState(0)
  const [missed, setMissed] = useState(false)
  const { prompt } = useAuth()
  const { play } = useSound()
  const sequence = 'FJFJ'
  const done = count === sequence.length
  function hit(key: string) {
    if (done) return
    const correct = key === sequence[count]
    setMissed(!correct)
    if (!correct) return
    play(count === sequence.length - 1 ? 'success' : 'tap')
    setCount(count + 1)
  }
  useEffect(() => {
    function press(event: KeyboardEvent) {
      if (prompt || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return
      if (/^[a-z]$/i.test(event.key)) hit(event.key.toUpperCase())
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  })
  return <>
    <Mascot mood={done ? 'celebrate' : missed ? 'encourage' : 'curious'}/>
    <h1>{done ? 'You’ve got it!' : 'Find the little bumps'}</h1>
    <p role="status">{done ? 'F and J are your anchors. Now you can find them without looking.' :
      (missed ? 'Almost! ' : '') + (sequence[count] === 'F' ? 'Press F with your left index finger.' : 'Press J with your right index finger.')}</p>
    <div className="first-keys">{['F','J'].map(key => <button type="button" key={key} onClick={() => hit(key)}
      className={done ? 'mastered' : sequence[count] === key ? 'lit' : ''}>{key}</button>)}</div>
    {done ? <button className="guide-cta" onClick={next} autoFocus>Continue</button> :
      <div className="key-trail" aria-label={`${count} of 4`}>{[...sequence].map((letter,i) =>
        <span key={i} className={i < count ? 'complete' : i === count ? 'current' : ''}>{i < count ? <Icon name="check" size={18}/> : letter}</span>)}</div>}
  </>
}

function Placement({ finish }: { finish: (sample: string, ms: number) => void }) {
  const [text, setText] = useState('')
  const start = useRef(0)
  const [duration, setDuration] = useState(0)
  return <>
    <Mascot mood="thinking"/>
    <h1>Find your pace</h1>
    <p>Type this sentence at a comfortable speed. The first key starts the clock.</p>
    <div className="pace">{[...PLACEMENT_TEXT].map((c,i) =>
      <span key={i} className={i === text.length ? 'cursor' : i >= text.length ? '' : text[i] === c ? 'right' : 'wrong'}>{c}</span>)}</div>
    <textarea autoFocus spellCheck={false} aria-label="Type the sentence" placeholder="Start typing here…" maxLength={PLACEMENT_TEXT.length}
      onPaste={e => e.preventDefault()} onDrop={e => e.preventDefault()} value={text} onChange={e => {
        const now = performance.now()
        if (!start.current) start.current = now
        if (!e.target.value) start.current = 0
        setText(e.target.value)
        setDuration(now - start.current)
      }}/>
    <button className="guide-cta" disabled={text.length !== PLACEMENT_TEXT.length} onClick={() => finish(text,duration)}>Continue</button>
    <button className="guide-link" onClick={() => finish('',0)}>Start with the basics</button>
  </>
}

export function Onboarding({ finish }: { finish: (index: number | null, preferences: OnboardingState) => void }) {
  const { openAuthPrompt, status } = useAuth()
  const { play } = useSound()
  const [step, setStep] = useState<Step>('welcome')
  const [experience, setExperience] = useState<OnboardingExperience>('new')
  const [goal, setGoal] = useState<OnboardingGoal>('steady')
  const [score, setScore] = useState<ReturnType<typeof placementFromSample> | null>(null)
  const placement = score ?? placementFromWpm(0, 'new')
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    if (step !== 'placement' && step !== 'sample') section.current?.focus({preventScroll:true})
  }, [step])
  const welcome = step === 'welcome'
  const position = steps.indexOf(step) - Number(['sample','goal','result'].includes(step))
  const [visited, setVisited] = useState<Step[]>([])
  function back() {
    play('select')
    setStep(visited.at(-1) ?? 'welcome')
    setVisited(old => old.slice(0, -1))
    window.scrollTo(0, 0)
  }
  function go(next: Step) {
    play('select')
    setVisited(old => [...old, step])
    setStep(next)
    window.scrollTo(0,0)
  }
  function complete(index: number | null) {
    finish(index, { ...defaultOnboardingState(), completed:true, completedAt:new Date().toISOString(),
      goal, experience, placementWpm:score?.wpm ?? null, recommendedIndex:placement.recommendedIndex })
  }
  return <main className={`guide guide-${step}`}>
    <Meadow/>
    <header>
      {welcome ? <div className="guide-logo"><Icon name="keyboard" size={36}/>rugo</div> :
        <button className="guide-back" onClick={back} aria-label="Back">←</button>}
      {!welcome && <progress value={position} max="5" aria-label="Getting started"/>}
      <SoundToggle compact/>
      {welcome && status === 'signed-out' && <button className="guide-login" onClick={() => openAuthPrompt('signin')}>Log in</button>}
    </header>
    <motion.section key={step} initial={{opacity:0,y:14}} animate={{opacity:1,y:0}} transition={{duration:.26,ease:'easeInOut'}}
      aria-label="Getting started" tabIndex={-1} ref={section}>
      {welcome && <>
        <div className="guide-art">
          <span aria-hidden="true">F</span><span aria-hidden="true">J</span>
          <i aria-hidden="true">✦</i><i aria-hidden="true">✦</i><i aria-hidden="true">✦</i>
          <Mascot mood="happy"/>
        </div>
        <h1>Hi, I’m <em>Rugo!</em></h1>
        <p>Try a warm-up. You’ll need an account for lessons and saved progress.</p>
        <aside className="guide-desktop-hint" role="note">
          <Icon name="keyboard" size={20}/>
          <span>For the best experience, use a desktop keyboard.</span>
        </aside>
        <button className="guide-cta" onClick={() => go('keys')}>Get started <span aria-hidden="true">→</span></button>
        <button className="guide-link" onClick={() => go('experience')}>I already know the home row</button>
      </>}
      {step === 'keys' && <FirstKeys next={() => go('experience')}/>}
      {step === 'experience' && <>
        <Mascot mood="curious"/>
        <h1>How do you type today?</h1>
        <div className="guide-choices">{experienceOptions.map(([id,title,detail],i) =>
          <button key={id} onClick={() => {
            setExperience(id)
            setScore(null)
            go(id === 'new' ? 'sample' : 'placement')
          }}>
            <b>{['A','Aa','Aa!'][i]}</b><span><strong>{title}</strong>{detail}</span><b>›</b>
          </button>)}</div>
      </>}
      {step === 'sample' && <GuidedSample next={() => go('goal')}/> }
      {step === 'placement' && <Placement finish={(text,ms) => {
        setScore(text ? placementFromSample(text,ms,experience) : null)
        go('goal')
      }}/>}
      {step === 'goal' && <>
        <Mascot mood="happy"/>
        <h1>Pick a daily lesson goal</h1>
        <p>Time in completed lessons counts toward this goal.</p>
        <div className="guide-choices">{goals.map(([id,label]) =>
          <button key={id} aria-pressed={goal === id} onClick={() => setGoal(id)}>
            <b>{goalMinutes(id)}</b><span><strong>{goalMinutes(id)} minutes</strong>{label}</span>
            {goal === id && <Icon name="check" size={24}/>}
          </button>)}</div>
        <button className="guide-cta" onClick={() => go('result')}>Set my goal</button>
      </>}
      {step === 'result' && <>
        <Mascot mood="celebrate"/>
        <h1>Your path is ready!</h1>
        <p>{placement.label}</p>
        {score && <p className="guide-reason">{placement.reason} Earlier chapters stay unearned.</p>}
        {score && placement.recommendedIndex > 0 && <button className="guide-link" onClick={() => setScore(null)}>Start with chapter one instead</button>}
        <div className="guide-summary">
          {score && <><strong>{score.wpm} WPM</strong><strong>{score.accuracy}% accuracy</strong></>}
          <strong>{goalMinutes(goal)} min a day</strong>
        </div>
        <button className="guide-cta" onClick={() => complete(placement.recommendedIndex)}>
          {status === 'signed-in' ? 'Start my lesson' : 'Sign up to start'}
        </button>
        <button className="guide-link" onClick={() => complete(null)}>Explore my path</button>
      </>}
    </motion.section>
  </main>
}
